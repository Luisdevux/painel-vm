import type {
  K8sClusterOverview,
  K8sEvent,
  K8sNamespaceSummary,
  K8sNodeSummary,
} from '@vmcontrol/shared';
import {
  assertNotProtectedNamespace,
  assertValidK8sName,
  PROTECTED_SYSTEM_NAMESPACES,
} from '../../domain/policies/k8s-validators.js';
import { normalizeK8sError, type K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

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
}
