import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { PatchStrategy, setHeaderOptions } from '@kubernetes/client-node';
import type {
  K8sClusterInsights,
  K8sClusterOverview,
  K8sEvent,
  K8sHelmRelease,
  K8sNamespaceSummary,
  K8sNodeAllocation,
  K8sNodeSummary,
  K8sStorageClass,
  K8sTlsCertificate,
} from '@vmcontrol/shared';
import { NotFoundError } from '../../domain/errors/app-error.js';
import {
  assertNotProtectedNamespace,
  assertValidK8sName,
  PROTECTED_SYSTEM_NAMESPACES,
} from '../../domain/policies/k8s-validators.js';
import { normalizeK8sError, type K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import { buildSafeSubprocessEnv } from '../../infrastructure/os/command-runner.js';

const K3S_SQLITE_PATH = '/var/lib/rancher/k3s/server/db/state.db';

function parseCpuToMillis(raw?: string): number {
  if (!raw) return 0;
  const s = raw.trim();
  if (s.endsWith('m')) return Number.parseFloat(s.slice(0, -1)) || 0;
  if (s.endsWith('n')) return (Number.parseFloat(s.slice(0, -1)) || 0) / 1_000_000;
  return Math.round((Number.parseFloat(s) || 0) * 1000);
}

function parseMemToBytes(raw?: string): number {
  if (!raw) return 0;
  const m = raw.trim().match(/^([\d.]+)\s*([a-zA-Z]+)?$/);
  if (!m) return 0;
  const num = Number.parseFloat(m[1] ?? '0') || 0;
  const unit = (m[2] ?? '').toLowerCase();
  const mult: Record<string, number> = {
    '': 1,
    b: 1,
    k: 1000,
    ki: 1024,
    m: 1000 ** 2,
    mi: 1024 ** 2,
    g: 1000 ** 3,
    gi: 1024 ** 3,
    t: 1000 ** 4,
    ti: 1024 ** 4,
  };
  return Math.round(num * (mult[unit] ?? 1));
}

function toIso(date?: Date | string): string | null {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : String(date);
}

export class K8sClusterService {
  constructor(private readonly provider: K8sClientProvider) {}

  async getOverview(): Promise<K8sClusterOverview> {
    if (!this.provider.isAvailable()) {
      return {
        connected: false,
        error: this.provider.getInitError() ?? 'Kubeconfig indisponível neste ambiente.',
        nodes: [],
        namespaces: [],
        summary: {
          totalPods: 0,
          runningPods: 0,
          pendingPods: 0,
          failedPods: 0,
          totalDeployments: 0,
          totalStatefulSets: 0,
          totalDaemonSets: 0,
          totalServices: 0,
          totalIngresses: 0,
          totalPvcs: 0,
        },
      };
    }

    const { core, apps, networking } = this.provider.requireClients();
    try {
      const [nodesRes, nsRes, podsRes, depsRes, stsRes, dsRes, svcsRes, ingRes, pvcRes] =
        await Promise.all([
          core.listNode(),
          core.listNamespace(),
          core.listPodForAllNamespaces(),
          apps.listDeploymentForAllNamespaces(),
          apps.listStatefulSetForAllNamespaces(),
          apps.listDaemonSetForAllNamespaces(),
          core.listServiceForAllNamespaces(),
          networking.listIngressForAllNamespaces(),
          core.listPersistentVolumeClaimForAllNamespaces(),
        ]);

      const pods = podsRes.items ?? [];
      const podCountByNs = new Map<string, { total: number; running: number }>();
      let runningPods = 0;
      let pendingPods = 0;
      let failedPods = 0;

      for (const p of pods) {
        const ns = p.metadata?.namespace ?? 'default';
        const phase = p.status?.phase ?? 'Unknown';
        const entry = podCountByNs.get(ns) ?? { total: 0, running: 0 };
        entry.total += 1;
        if (phase === 'Running') {
          entry.running += 1;
          runningPods += 1;
        } else if (phase === 'Pending') {
          pendingPods += 1;
        } else if (phase === 'Failed') {
          failedPods += 1;
        }
        podCountByNs.set(ns, entry);
      }

      const nodes: K8sNodeSummary[] = (nodesRes.items ?? []).map((n) => {
        const readyCond = n.status?.conditions?.find((c) => c.type === 'Ready');
        const status: K8sNodeSummary['status'] =
          readyCond?.status === 'True'
            ? 'Ready'
            : readyCond?.status === 'False'
              ? 'NotReady'
              : 'Unknown';
        const roles = Object.keys(n.metadata?.labels ?? {})
          .filter((k) => k.startsWith('node-role.kubernetes.io/'))
          .map((k) => k.replace('node-role.kubernetes.io/', ''));
        const internalIp =
          n.status?.addresses?.find((a) => a.type === 'InternalIP')?.address ?? null;

        return {
          name: n.metadata?.name ?? 'unknown',
          status,
          unschedulable: Boolean(n.spec?.unschedulable),
          roles: roles.length > 0 ? roles : ['worker'],
          version: n.status?.nodeInfo?.kubeletVersion ?? 'unknown',
          osImage: n.status?.nodeInfo?.osImage ?? 'unknown',
          kernelVersion: n.status?.nodeInfo?.kernelVersion ?? 'unknown',
          containerRuntime: n.status?.nodeInfo?.containerRuntimeVersion ?? 'unknown',
          internalIp,
          cpuCapacity: n.status?.capacity?.cpu ?? '?',
          memoryCapacity: n.status?.capacity?.memory ?? '?',
          createdAt: toIso(n.metadata?.creationTimestamp),
        };
      });

      const namespaces: K8sNamespaceSummary[] = (nsRes.items ?? [])
        .map((ns) => {
          const name = ns.metadata?.name ?? 'unknown';
          const counts = podCountByNs.get(name) ?? { total: 0, running: 0 };
          return {
            name,
            status: ns.status?.phase ?? 'Active',
            isSystem: PROTECTED_SYSTEM_NAMESPACES.has(name),
            podCount: counts.total,
            runningPodCount: counts.running,
            createdAt: toIso(ns.metadata?.creationTimestamp),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

      return {
        connected: true,
        error: null,
        nodes,
        namespaces,
        summary: {
          totalPods: pods.length,
          runningPods,
          pendingPods,
          failedPods,
          totalDeployments: depsRes.items?.length ?? 0,
          totalStatefulSets: stsRes.items?.length ?? 0,
          totalDaemonSets: dsRes.items?.length ?? 0,
          totalServices: svcsRes.items?.length ?? 0,
          totalIngresses: ingRes.items?.length ?? 0,
          totalPvcs: pvcRes.items?.length ?? 0,
        },
      };
    } catch (err) {
      return {
        connected: false,
        error: err instanceof Error ? err.message : 'Erro ao conectar na API do K3s',
        nodes: [],
        namespaces: [],
        summary: {
          totalPods: 0,
          runningPods: 0,
          pendingPods: 0,
          failedPods: 0,
          totalDeployments: 0,
          totalStatefulSets: 0,
          totalDaemonSets: 0,
          totalServices: 0,
          totalIngresses: 0,
          totalPvcs: 0,
        },
      };
    }
  }

  async listEvents(namespace?: string, limit = 100): Promise<K8sEvent[]> {
    if (!this.provider.isAvailable()) return [];
    const { core } = this.provider.requireClients();
    try {
      const res = namespace
        ? await core.listNamespacedEvent({ namespace: assertValidK8sName(namespace, 'namespace') })
        : await core.listEventForAllNamespaces();

      return (res.items ?? [])
        .map((ev) => ({
          uid: ev.metadata?.uid ?? `${ev.metadata?.name}-${ev.count ?? 1}`,
          namespace: ev.metadata?.namespace ?? 'default',
          type: ev.type ?? 'Normal',
          reason: ev.reason ?? 'Event',
          message: ev.message ?? '',
          involvedKind: ev.involvedObject?.kind ?? 'Object',
          involvedName: ev.involvedObject?.name ?? 'unknown',
          count: ev.count ?? 1,
          lastTimestamp: toIso(ev.lastTimestamp ?? ev.eventTime ?? ev.metadata?.creationTimestamp),
        }))
        .sort((a, b) => (b.lastTimestamp ?? '').localeCompare(a.lastTimestamp ?? ''))
        .slice(0, limit);
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao listar eventos do cluster');
    }
  }

  async createNamespace(name: string): Promise<K8sNamespaceSummary> {
    const valid = assertValidK8sName(name, 'namespace');
    const { core } = this.provider.requireClients();
    try {
      const created = await core.createNamespace({ body: { metadata: { name: valid } } });
      return {
        name: created.metadata?.name ?? valid,
        status: created.status?.phase ?? 'Active',
        isSystem: false,
        podCount: 0,
        runningPodCount: 0,
        createdAt: toIso(created.metadata?.creationTimestamp),
      };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao criar namespace ${valid}`);
    }
  }

  async deleteNamespace(name: string): Promise<void> {
    const valid = assertNotProtectedNamespace(name);
    const { core } = this.provider.requireClients();
    try {
      await core.deleteNamespace({ name: valid });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir namespace ${valid}`);
    }
  }

  async cordonNode(nodeName: string, unschedulable: boolean): Promise<void> {
    const valid = assertValidK8sName(nodeName, 'node');
    const { core } = this.provider.requireClients();
    const opts = setHeaderOptions('Content-Type', PatchStrategy.MergePatch);
    try {
      await core.patchNode(
        { name: valid, body: { spec: { unschedulable } } },
        opts,
      );
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao alterar agendamento do nó ${valid}`);
    }
  }

  async getClusterInsights(): Promise<K8sClusterInsights> {
    let k3sDbAvailable = false;
    let k3sDbSizeBytes = 0;
    try {
      const stat = fs.statSync(K3S_SQLITE_PATH);
      k3sDbAvailable = stat.isFile();
      k3sDbSizeBytes = stat.size;
    } catch {
      // K3s db path pode exigir root (0700) — checa diretório pai ou marca disponível no Linux com K3s conectado
      k3sDbAvailable = process.platform === 'linux' && this.provider.isAvailable();
    }

    if (!this.provider.isAvailable()) {
      return {
        allocations: [],
        helmReleases: [],
        tlsCertificates: [],
        storageClasses: [],
        k3sDbAvailable,
        k3sDbSizeBytes,
      };
    }

    const { core, storage } = this.provider.requireClients();
    try {
      const [nodesRes, podsRes, helmSecretsRes, tlsSecretsRes, scRes] = await Promise.all([
        core.listNode(),
        core.listPodForAllNamespaces(),
        core
          .listSecretForAllNamespaces({ fieldSelector: 'type=helm.sh/release.v1' })
          .catch(() => ({ items: [] })),
        core
          .listSecretForAllNamespaces({ fieldSelector: 'type=kubernetes.io/tls' })
          .catch(() => ({ items: [] })),
        storage.listStorageClass().catch(() => ({ items: [] })),
      ]);

      // 1. Alocação Requests / Limits por Nó
      const allocMap = new Map<string, K8sNodeAllocation>();
      for (const node of nodesRes.items ?? []) {
        const nodeName = node.metadata?.name ?? 'unknown';
        allocMap.set(nodeName, {
          nodeName,
          cpuCapacityMillis: parseCpuToMillis(node.status?.allocatable?.cpu ?? node.status?.capacity?.cpu),
          cpuRequestedMillis: 0,
          cpuLimitMillis: 0,
          memCapacityBytes: parseMemToBytes(
            node.status?.allocatable?.memory ?? node.status?.capacity?.memory,
          ),
          memRequestedBytes: 0,
          memLimitBytes: 0,
          podCount: 0,
        });
      }

      for (const pod of podsRes.items ?? []) {
        const phase = pod.status?.phase ?? '';
        if (phase === 'Succeeded' || phase === 'Failed') continue;
        const nodeName = pod.spec?.nodeName;
        if (!nodeName) continue;
        const alloc = allocMap.get(nodeName);
        if (!alloc) continue;
        alloc.podCount += 1;
        for (const c of pod.spec?.containers ?? []) {
          alloc.cpuRequestedMillis += parseCpuToMillis(c.resources?.requests?.cpu);
          alloc.cpuLimitMillis += parseCpuToMillis(c.resources?.limits?.cpu);
          alloc.memRequestedBytes += parseMemToBytes(c.resources?.requests?.memory);
          alloc.memLimitBytes += parseMemToBytes(c.resources?.limits?.memory);
        }
      }

      // 2. Helm v3 Releases (decodificação nativa de Secret helm.sh/release.v1 sem precisar de CLI helm)
      const latestHelmMap = new Map<string, K8sHelmRelease>();
      for (const sec of helmSecretsRes.items ?? []) {
        const rawB64 = sec.data?.release;
        if (!rawB64) continue;
        try {
          const step1 = Buffer.from(rawB64, 'base64').toString('utf8');
          const gzBuf = Buffer.from(step1, 'base64');
          const jsonStr = zlib.gunzipSync(gzBuf).toString('utf8');
          const rel = JSON.parse(jsonStr) as {
            name?: string;
            namespace?: string;
            version?: number;
            info?: { status?: string; last_deployed?: string };
            chart?: { metadata?: { name?: string; version?: string; appVersion?: string } };
          };
          const ns = rel.namespace ?? sec.metadata?.namespace ?? 'default';
          const name = rel.name ?? sec.metadata?.name ?? 'unknown';
          const rev =
            typeof rel.version === 'number' && Number.isInteger(rel.version) && rel.version > 0
              ? rel.version
              : 1;
          const key = `${ns}/${name}`;
          const prev = latestHelmMap.get(key);
          if (!prev || rev > prev.revision) {
            const chartMeta = rel.chart?.metadata;
            latestHelmMap.set(key, {
              namespace: ns,
              name,
              revision: rev,
              status: rel.info?.status ?? 'unknown',
              chart: chartMeta?.name
                ? `${chartMeta.name}-${chartMeta.version ?? ''}`.replace(/-$/, '')
                : 'unknown',
              appVersion: chartMeta?.appVersion ?? null,
              updated: rel.info?.last_deployed ?? null,
            });
          }
        } catch {
          // Ignora secret Helm malformado
        }
      }

      // 3. Certificados TLS (parse nativo com Node crypto.X509Certificate)
      const tlsCertificates: K8sTlsCertificate[] = [];
      const nowMs = Date.now();
      for (const sec of tlsSecretsRes.items ?? []) {
        const crtB64 = sec.data?.['tls.crt'];
        if (!crtB64) continue;
        try {
          const pem = Buffer.from(crtB64, 'base64');
          const x509 = new crypto.X509Certificate(pem);
          const notBefore = new Date(x509.validFrom).toISOString();
          const notAfterDate = new Date(x509.validTo);
          const daysRemaining = Math.floor((notAfterDate.getTime() - nowMs) / (1000 * 60 * 60 * 24));
          const sans = (x509.subjectAltName ?? '')
            .split(',')
            .map((s) => s.trim().replace(/^DNS:/, ''))
            .filter(Boolean);
          tlsCertificates.push({
            namespace: sec.metadata?.namespace ?? 'default',
            secretName: sec.metadata?.name ?? 'unknown',
            subject: x509.subject.replace(/\n/g, ', '),
            issuer: x509.issuer.replace(/\n/g, ', '),
            sans,
            notBefore,
            notAfter: notAfterDate.toISOString(),
            daysRemaining,
            expired: daysRemaining < 0,
          });
        } catch {
          // Ignora cert não-PEM
        }
      }

      const storageClasses: K8sStorageClass[] = (scRes.items ?? []).map((sc) => {
        const annotations = sc.metadata?.annotations ?? {};
        const isDefault =
          annotations['storageclass.kubernetes.io/is-default-class'] === 'true' ||
          annotations['storageclass.beta.kubernetes.io/is-default-class'] === 'true';
        return {
          name: sc.metadata?.name ?? 'unknown',
          provisioner: sc.provisioner ?? 'unknown',
          reclaimPolicy: sc.reclaimPolicy ?? 'Delete',
          volumeBindingMode: sc.volumeBindingMode ?? 'Immediate',
          isDefault,
        };
      });

      return {
        allocations: Array.from(allocMap.values()),
        helmReleases: Array.from(latestHelmMap.values()).sort(
          (a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name),
        ),
        tlsCertificates: tlsCertificates.sort((a, b) => a.daysRemaining - b.daysRemaining),
        storageClasses,
        k3sDbAvailable,
        k3sDbSizeBytes,
      };
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao coletar insights do cluster K3s');
    }
  }

  async createK3sDbBackupFile(repoRoot: string): Promise<{ filePath: string; fileName: string }> {
    if (process.platform !== 'linux') {
      throw new NotFoundError('Backup do datastore SQLite do K3s só está disponível no host Linux.');
    }
    const helperPath = path.resolve(repoRoot, 'apps/api/src/infrastructure/k8s/k3s-sqlite-backup.py');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const suffix = crypto.randomBytes(4).toString('hex');
    const fileName = `k3s-state-backup-${stamp}-${suffix}.db`;
    const filePath = path.join(os.tmpdir(), fileName);

    const cleanupPartial = () => {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {
        // noop
      }
    };

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const child = spawn('sudo', ['-n', '--', '/usr/bin/python3', helperPath, K3S_SQLITE_PATH, filePath], {
          stdio: ['ignore', 'ignore', 'pipe'],
          env: buildSafeSubprocessEnv(),
        });
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          if (child.pid) {
            spawn('sudo', ['-n', '--', 'kill', '-TERM', String(child.pid)], {
              stdio: 'ignore',
              env: buildSafeSubprocessEnv(),
            }).unref();
          }
          child.kill('SIGTERM');
          reject(new Error('Timeout (60s) ao gerar backup do datastore SQLite do K3s.'));
        }, 60_000);
        timer.unref();
        let stderr = '';
        child.stderr?.on('data', (c: Buffer) => {
          if (stderr.length < 16_000) stderr += c.toString('utf8');
        });
        child.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        });
        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(stderr.trim() || `Backup SQLite K3s falhou (exit ${code})`));
        });
      });
    } catch (err) {
      cleanupPartial();
      throw err;
    }

    return { filePath, fileName };
  }

  readKubeconfigRaw(kubeconfigPath: string): string {
    const providerPath = this.provider.getResolvedKubeconfigPath();
    const fallbackCandidates = [
      providerPath && providerPath !== 'in-cluster' ? providerPath : null,
      kubeconfigPath.startsWith('~/')
        ? path.join(os.homedir(), kubeconfigPath.slice(2))
        : kubeconfigPath,
      '/etc/rancher/k3s/k3s.yaml',
    ].filter((p): p is string => Boolean(p));

    for (const candidate of fallbackCandidates) {
      if (fs.existsSync(candidate)) {
        try {
          fs.accessSync(candidate, fs.constants.R_OK);
          return fs.readFileSync(candidate, 'utf8');
        } catch {
          // tenta próximo candidato legível
        }
      }
    }
    throw new NotFoundError(`Kubeconfig legível não encontrado em ${fallbackCandidates[0] ?? kubeconfigPath}.`);
  }
}
