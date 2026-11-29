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
    if (systemdStatus) return { ...systemdStatus, checkedAt };

    // 2. Caso contrário, inspeciona o pod no K3s (kube-system)
    const k3sStatus = await this.checkK3sPod();
    return { ...k3sStatus, checkedAt };
  }

  private async checkSystemd(): Promise<Omit<CloudflareTunnelStatus, 'checkedAt'> | null> {
    try {
      const { stdout } = await this.runner.run('systemctl', ['is-active', 'cloudflared'], {
        timeoutMs: 4000,
      });
      if (stdout.trim() !== 'active') return null;

      let logs = '';
      try {
        const res = await this.runner.run(
          'journalctl',
          ['-u', 'cloudflared', '-n', '60', '--no-pager', '-o', 'cat'],
          { useSudo: true, timeoutMs: 6000 },
        );
        logs = res.stdout;
      } catch {
        // Logs opcionais
      }

      const parsed = parseCloudflaredLogs(logs);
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
        const pod = podList.items[0];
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
        const ready = pod.status?.containerStatuses?.some((c) => c.ready) ?? false;

        let rawLogs = '';
        try {
          rawLogs = await core.readNamespacedPodLog({
            namespace: 'kube-system',
            name: podName,
            tailLines: 80,
          });
        } catch {
          // Sem logs disponíveis
        }

        const parsed = parseCloudflaredLogs(rawLogs);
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
      const pod = list.items?.[0];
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
      const ready = pod.status?.containerStatuses?.some((c) => c.ready) ?? false;

      let rawLogs = '';
      try {
        const logRes = await this.runner.run(
          'kubectl',
          ['logs', '-n', 'kube-system', podName, '--tail=80'],
          { timeoutMs: 8000 },
        );
        rawLogs = logRes.stdout;
      } catch {
        // Sem logs disponíveis
      }

      const parsed = parseCloudflaredLogs(rawLogs);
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
