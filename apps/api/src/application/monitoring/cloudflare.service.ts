import type { CloudflareTunnelStatus } from '@vmcontrol/shared';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

export interface ParsedCloudflaredLogs {
  version: string | null;
  latestVersionHint: string | null;
  edgeLocations: string[];
  activeConnections: number;
  recentLogs: string[];
}

export interface ParsedCloudflaredMetrics {
  version: string | null;
  activeConnections: number | null;
  edgeLocations: string[];
}

export function parseCloudflaredMetrics(raw: string): ParsedCloudflaredMetrics {
  let version: string | null = null;
  let activeConnections: number | null = null;
  const locations = new Set<string>();

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('build_info{')) {
      const m = line.match(/(?:^|[{,])\s*version="([^"]+)"/);
      if (m?.[1]) version = m[1];
      continue;
    }

    if (line.startsWith('cloudflared_tunnel_ha_connections')) {
      const m = line.match(/^cloudflared_tunnel_ha_connections(?:\{[^}]*\})?\s+(\d+(?:\.\d+)?)/);
      if (m?.[1]) activeConnections = Math.round(Number.parseFloat(m[1]));
      continue;
    }

    if (line.startsWith('cloudflared_tunnel_server_locations{')) {
      const locMatch = line.match(/(?:^|[{,])\s*edge_location="([a-z0-9_-]+)"/i);
      const valMatch = line.match(/\}\s+(\d+(?:\.\d+)?)/);
      if (locMatch?.[1] && valMatch?.[1] && Number.parseFloat(valMatch[1]) >= 1) {
        locations.add(locMatch[1].toLowerCase());
      }
    }
  }

  return {
    version,
    activeConnections,
    edgeLocations: Array.from(locations).sort(),
  };
}

const SAFE_IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

async function fetchCloudflaredMetrics(host: string, port = 20241): Promise<ParsedCloudflaredMetrics | null> {
  if (!SAFE_IPV4_RE.test(host)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`http://${host}:${port}/metrics`, { signal: controller.signal });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const text = await res.text();
    return parseCloudflaredMetrics(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function mergeMetricsAndLogs(
  metrics: ParsedCloudflaredMetrics | null,
  parsed: ParsedCloudflaredLogs,
): ParsedCloudflaredLogs {
  if (!metrics) return parsed;
  return {
    version: metrics.version ?? parsed.version,
    latestVersionHint: parsed.latestVersionHint,
    edgeLocations: metrics.edgeLocations.length > 0 ? metrics.edgeLocations : parsed.edgeLocations,
    activeConnections:
      metrics.activeConnections !== null ? metrics.activeConnections : parsed.activeConnections,
    recentLogs: parsed.recentLogs,
  };
}

export function parseCloudflaredLogs(raw: string): ParsedCloudflaredLogs {
  const lines = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let version: string | null = null;
  let latestVersionHint: string | null = null;
  const connToLocation = new Map<string, string>();
  const seenLocations = new Set<string>();

  for (const line of lines) {
    const outdatedMatch = line.match(
      /Your version\s+([\w.-]+)\s+is outdated\.\s*We recommend upgrading it to\s+([\w.-]+)/i,
    );
    if (outdatedMatch) {
      version = outdatedMatch[1] ?? version;
      latestVersionHint = outdatedMatch[2] ?? latestVersionHint;
    }

    const startupVer = line.match(/Version\s+([\d.]+)/);
    if (startupVer && !version) {
      version = startupVer[1] ?? null;
    }

    const regMatch = line.match(/Registered tunnel connection.*connIndex=(\d+).*location=([a-z0-9]+)/i);
    if (regMatch) {
      const idx = regMatch[1]!;
      const loc = regMatch[2]!.toLowerCase();
      connToLocation.set(idx, loc);
      seenLocations.add(loc);
    }
  }

  const edgeLocations = Array.from(
    connToLocation.size > 0 ? new Set(connToLocation.values()) : seenLocations,
  ).sort();

  return {
    version,
    latestVersionHint,
    edgeLocations,
    activeConnections: connToLocation.size,
    recentLogs: lines.slice(-25),
  };
}

interface K8sPodList {
  items?: Array<{
    metadata?: { name?: string };
    status?: {
      phase?: string;
      podIP?: string;
      containerStatuses?: Array<{ ready?: boolean; image?: string }>;
    };
  }>;
}

export class CloudflareMonitorService {
  constructor(
    private readonly runner: CommandRunner,
    private readonly k8sProvider?: K8sClientProvider,
  ) {}

  async getStatus(): Promise<CloudflareTunnelStatus> {
    const checkedAt = new Date().toISOString();

    if (process.platform !== 'linux') {
      return {
        mode: 'unavailable',
        healthy: false,
        podName: null,
        version: null,
        latestVersionHint: null,
        activeConnections: 0,
        edgeLocations: [],
        recentLogs: [],
        error: 'Monitoramento do cloudflared disponível apenas no host Linux.',
        checkedAt,
      };
    }

    // 1. Verifica primeiro se o cloudflared está ativo nativamente via systemd
    const systemdStatus = await this.checkSystemd();
    if (systemdStatus?.healthy) return { ...systemdStatus, checkedAt };

    // 2. Caso contrário, inspeciona o pod/deployment no K3s (kube-system)
    const k3sStatus = await this.checkK3sPod();
    if (k3sStatus.mode !== 'unavailable') return { ...k3sStatus, checkedAt };

    // 3. Se K3s não possui cloudflared mas existe unit systemd instalada (inativa/falha), reporta modo systemd unhealthy
    if (systemdStatus) return { ...systemdStatus, checkedAt };
    return { ...k3sStatus, checkedAt };
  }

  private async checkSystemd(): Promise<Omit<CloudflareTunnelStatus, 'checkedAt'> | null> {
    try {
      const res = await this.runner.run('systemctl', ['is-active', 'cloudflared'], {
        timeoutMs: 4000,
        allowNonZeroExit: true,
      });
      const state = res.stdout.trim();
      if (state !== 'active') {
        // Verifica se o serviço existe/está instalado (failed/inactive) para permitir alerta cloudflare_down
        const loadRes = await this.runner
          .run('systemctl', ['show', 'cloudflared', '--property=LoadState', '--value'], {
            timeoutMs: 4000,
            allowNonZeroExit: true,
          })
          .catch(() => ({ stdout: '' }));
        if (loadRes.stdout.trim() === 'loaded') {
          return {
            mode: 'systemd',
            healthy: false,
            podName: 'cloudflared.service',
            version: null,
            latestVersionHint: null,
            activeConnections: 0,
            edgeLocations: [],
            recentLogs: [],
            error: `Serviço cloudflared.service não está ativo (estado: ${state || 'inativo'}).`,
          };
        }
        return null;
      }

      const [metrics, logs] = await Promise.all([
        fetchCloudflaredMetrics('127.0.0.1'),
        this.runner
          .run('journalctl', ['-u', 'cloudflared', '-n', '500', '--no-pager', '-o', 'cat'], {
            useSudo: true,
            timeoutMs: 6000,
          })
          .then((r) => r.stdout)
          .catch(() => ''),
      ]);

      const parsed = mergeMetricsAndLogs(metrics, parseCloudflaredLogs(logs));
      return {
        mode: 'systemd',
        healthy: true,
        podName: 'cloudflared.service',
        version: parsed.version,
        latestVersionHint: parsed.latestVersionHint,
        activeConnections: parsed.activeConnections,
        edgeLocations: parsed.edgeLocations,
        recentLogs: parsed.recentLogs,
        error: null,
      };
    } catch {
      return null;
    }
  }

  private async checkK3sPod(): Promise<Omit<CloudflareTunnelStatus, 'checkedAt'>> {
    try {
      // Prefere API oficial @kubernetes/client-node (respeita KUBECONFIG_PATH configurado sem depender de env no kubectl)
      if (this.k8sProvider?.isAvailable()) {
        const { core } = this.k8sProvider.requireClients();
        const podList = await core.listNamespacedPod({
          namespace: 'kube-system',
          labelSelector: 'app=cloudflared',
        });
        const pod =
          podList.items.find(
            (p) => p.status?.phase === 'Running' && p.status?.containerStatuses?.some((c) => c.ready),
          ) ?? podList.items[0];
        if (!pod?.metadata?.name) {
          const { apps } = this.k8sProvider.requireClients();
          const hasDeploy = await apps
            .readNamespacedDeployment({ namespace: 'kube-system', name: 'cloudflared' })
            .then(() => true)
            .catch(() => false);
          return {
            mode: hasDeploy ? 'k3s' : 'unavailable',
            healthy: false,
            podName: hasDeploy ? 'deployment/cloudflared' : null,
            version: null,
            latestVersionHint: null,
            activeConnections: 0,
            edgeLocations: [],
            recentLogs: [],
            error: hasDeploy
              ? 'Deployment cloudflared existe em kube-system mas não há nenhum pod em execução.'
              : 'Nenhum pod cloudflared encontrado em kube-system e systemd inativo.',
          };
        }

        const podName = pod.metadata.name;
        const podIp = pod.status?.podIP ?? '';
        const ready = pod.status?.containerStatuses?.some((c) => c.ready) ?? false;

        const [metrics, rawLogs] = await Promise.all([
          podIp ? fetchCloudflaredMetrics(podIp) : Promise.resolve(null),
          core
            .readNamespacedPodLog({
              namespace: 'kube-system',
              name: podName,
              tailLines: 2000,
              limitBytes: 512 * 1024,
            })
            .catch(() => ''),
        ]);

        const parsed = mergeMetricsAndLogs(metrics, parseCloudflaredLogs(rawLogs));
        return {
          mode: 'k3s',
          healthy: ready,
          podName,
          version: parsed.version,
          latestVersionHint: parsed.latestVersionHint,
          activeConnections: parsed.activeConnections,
          edgeLocations: parsed.edgeLocations,
          recentLogs: parsed.recentLogs,
          error: ready ? null : `Pod ${podName} não está Ready (${pod.status?.phase ?? 'Unknown'}).`,
        };
      }

      const { stdout } = await this.runner.run(
        'kubectl',
        ['get', 'pods', '-n', 'kube-system', '-l', 'app=cloudflared', '-o', 'json'],
        { timeoutMs: 8000 },
      );

      const list = JSON.parse(stdout) as K8sPodList;
      const items = list.items ?? [];
      const pod =
        items.find(
          (p) => p.status?.phase === 'Running' && p.status?.containerStatuses?.some((c) => c.ready),
        ) ?? items[0];
      if (!pod?.metadata?.name) {
        return {
          mode: 'unavailable',
          healthy: false,
          podName: null,
          version: null,
          latestVersionHint: null,
          activeConnections: 0,
          edgeLocations: [],
          recentLogs: [],
          error: 'Nenhum pod cloudflared encontrado em kube-system e systemd inativo.',
        };
      }

      const podName = pod.metadata.name;
      const podIp = pod.status?.podIP ?? '';
      const ready = pod.status?.containerStatuses?.some((c) => c.ready) ?? false;

      const [metrics, rawLogs] = await Promise.all([
        podIp ? fetchCloudflaredMetrics(podIp) : Promise.resolve(null),
        this.runner
          .run('kubectl', ['logs', '-n', 'kube-system', podName, '--tail=2000', '--limit-bytes=524288'], {
            timeoutMs: 8000,
          })
          .then((r) => r.stdout)
          .catch(() => ''),
      ]);

      const parsed = mergeMetricsAndLogs(metrics, parseCloudflaredLogs(rawLogs));
      return {
        mode: 'k3s',
        healthy: ready,
        podName,
        version: parsed.version,
        latestVersionHint: parsed.latestVersionHint,
        activeConnections: parsed.activeConnections,
        edgeLocations: parsed.edgeLocations,
        recentLogs: parsed.recentLogs,
        error: ready ? null : `Pod ${podName} não está Ready (${pod.status?.phase ?? 'Unknown'}).`,
      };
    } catch (err) {
      return {
        mode: 'unavailable',
        healthy: false,
        podName: null,
        version: null,
        latestVersionHint: null,
        activeConnections: 0,
        edgeLocations: [],
        recentLogs: [],
        error: err instanceof Error ? err.message : 'Falha ao consultar status do cloudflared.',
      };
    }
  }
}
