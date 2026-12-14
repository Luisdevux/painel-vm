import { PatchStrategy, setHeaderOptions, type V1Container, type V1Pod } from '@kubernetes/client-node';
import type {
  K8sJob,
  K8sPod,
  K8sPodDescribe,
  K8sWorkload,
  K8sWorkloadKind,
  K8sWorkloadRevision,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertValidK8sName, assertValidOciImage } from '../../domain/policies/k8s-validators.js';
import { normalizeK8sError, type K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

function toIso(date?: Date | string): string | null {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : String(date);
}

function mapContainers(containers?: V1Container[]) {
  return (containers ?? []).map((c) => ({
    name: c.name,
    image: c.image ?? '',
    cpuRequest: c.resources?.requests?.cpu ?? null,
    cpuLimit: c.resources?.limits?.cpu ?? null,
    memRequest: c.resources?.requests?.memory ?? null,
    memLimit: c.resources?.limits?.memory ?? null,
  }));
}

function sumPodUsage(containers: Array<{ usage: { cpu: string; memory: string } }>): {
  cpu: string;
  mem: string;
} {
  let cpuNano = 0;
  let memKi = 0;

  for (const c of containers) {
    const cpuStr = c.usage.cpu ?? '0';
    if (cpuStr.endsWith('n')) cpuNano += Number.parseInt(cpuStr, 10) || 0;
    else if (cpuStr.endsWith('u')) cpuNano += (Number.parseInt(cpuStr, 10) || 0) * 1000;
    else if (cpuStr.endsWith('m')) cpuNano += (Number.parseInt(cpuStr, 10) || 0) * 1_000_000;
    else cpuNano += Math.round((Number.parseFloat(cpuStr) || 0) * 1_000_000_000);

    const memStr = c.usage.memory ?? '0';
    if (memStr.endsWith('Ki')) memKi += Number.parseInt(memStr, 10) || 0;
    else if (memStr.endsWith('Mi')) memKi += (Number.parseInt(memStr, 10) || 0) * 1024;
    else if (memStr.endsWith('Gi')) memKi += Math.round((Number.parseFloat(memStr) || 0) * 1024 * 1024);
    else if (memStr.endsWith('Ti')) memKi += Math.round((Number.parseFloat(memStr) || 0) * 1024 * 1024 * 1024);
    else if (memStr.endsWith('K') || memStr.endsWith('k')) memKi += Math.round(((Number.parseFloat(memStr) || 0) * 1000) / 1024);
    else if (memStr.endsWith('M')) memKi += Math.round(((Number.parseFloat(memStr) || 0) * 1_000_000) / 1024);
    else if (memStr.endsWith('G')) memKi += Math.round(((Number.parseFloat(memStr) || 0) * 1_000_000_000) / 1024);
    else memKi += Math.round((Number.parseInt(memStr, 10) || 0) / 1024);
  }

  const cpuMc = Math.round(cpuNano / 1_000_000);
  const memMi = Math.round(memKi / 1024);
  return {
    cpu: `${cpuMc}m`,
    mem: memMi >= 1024 ? `${(memMi / 1024).toFixed(2)}Gi` : `${memMi}Mi`,
  };
}

function mapPodSummary(
  p: V1Pod,
  usage?: { cpu: string; mem: string },
): K8sPod {
  const pNs = p.metadata?.namespace ?? 'default';
  const pName = p.metadata?.name ?? 'unknown';
  const statuses = p.status?.containerStatuses ?? [];
  const containers = statuses.map((cs) => {
    const state = cs.state?.running
      ? 'Running'
      : cs.state?.waiting
        ? 'Waiting'
        : cs.state?.terminated
          ? 'Terminated'
          : 'Unknown';
    const reason = cs.state?.waiting?.reason ?? cs.state?.terminated?.reason ?? null;
    return {
      name: cs.name,
      image: cs.image,
      ready: cs.ready,
      state,
      reason,
      restarts: cs.restartCount ?? 0,
    };
  });
  const ready = containers.length > 0 && containers.every((c) => c.ready);
  const restarts = containers.reduce((sum, c) => sum + c.restarts, 0);
  const owner = p.metadata?.ownerReferences?.[0];

  return {
    namespace: pNs,
    name: pName,
    phase: p.status?.phase ?? 'Unknown',
    ready,
    restarts,
    nodeName: p.spec?.nodeName ?? null,
    podIp: p.status?.podIP ?? null,
    ownerKind: owner?.kind ?? null,
    ownerName: owner?.name ?? null,
    cpuUsage: usage?.cpu ?? null,
    memUsage: usage?.mem ?? null,
    containers,
    createdAt: toIso(p.metadata?.creationTimestamp),
  };
}

export class K8sWorkloadService {
  constructor(private readonly provider: K8sClientProvider) {}

  async listWorkloads(namespace?: string): Promise<K8sWorkload[]> {
    if (!this.provider.isAvailable()) return [];
    const { apps, batch } = this.provider.requireClients();
    const ns = namespace ? assertValidK8sName(namespace, 'namespace') : undefined;

    try {
      const [depsRes, stsRes, dsRes, cjRes] = await Promise.all([
        ns ? apps.listNamespacedDeployment({ namespace: ns }) : apps.listDeploymentForAllNamespaces(),
        ns ? apps.listNamespacedStatefulSet({ namespace: ns }) : apps.listStatefulSetForAllNamespaces(),
        ns ? apps.listNamespacedDaemonSet({ namespace: ns }) : apps.listDaemonSetForAllNamespaces(),
        ns ? batch.listNamespacedCronJob({ namespace: ns }) : batch.listCronJobForAllNamespaces(),
      ]);

      const workloads: K8sWorkload[] = [];

      for (const d of depsRes.items ?? []) {
        const revRaw = d.metadata?.annotations?.['deployment.kubernetes.io/revision'];
        workloads.push({
          kind: 'deployment',
          namespace: d.metadata?.namespace ?? 'default',
          name: d.metadata?.name ?? 'unknown',
          desiredReplicas: d.spec?.replicas ?? 1,
          readyReplicas: d.status?.readyReplicas ?? 0,
          availableReplicas: d.status?.availableReplicas ?? 0,
          containers: mapContainers(d.spec?.template?.spec?.containers),
          schedule: null,
          suspended: null,
          revision: revRaw ? Number.parseInt(revRaw, 10) || null : null,
          createdAt: toIso(d.metadata?.creationTimestamp),
        });
      }

      for (const s of stsRes.items ?? []) {
        workloads.push({
          kind: 'statefulset',
          namespace: s.metadata?.namespace ?? 'default',
          name: s.metadata?.name ?? 'unknown',
          desiredReplicas: s.spec?.replicas ?? 1,
          readyReplicas: s.status?.readyReplicas ?? 0,
          availableReplicas: s.status?.availableReplicas ?? s.status?.readyReplicas ?? 0,
          containers: mapContainers(s.spec?.template?.spec?.containers),
          schedule: null,
          suspended: null,
          revision: null,
          createdAt: toIso(s.metadata?.creationTimestamp),
        });
      }

      for (const ds of dsRes.items ?? []) {
        workloads.push({
          kind: 'daemonset',
          namespace: ds.metadata?.namespace ?? 'default',
          name: ds.metadata?.name ?? 'unknown',
          desiredReplicas: ds.status?.desiredNumberScheduled ?? 0,
          readyReplicas: ds.status?.numberReady ?? 0,
          availableReplicas: ds.status?.numberAvailable ?? 0,
          containers: mapContainers(ds.spec?.template?.spec?.containers),
          schedule: null,
          suspended: null,
          revision: null,
          createdAt: toIso(ds.metadata?.creationTimestamp),
        });
      }

      for (const cj of cjRes.items ?? []) {
        workloads.push({
          kind: 'cronjob',
          namespace: cj.metadata?.namespace ?? 'default',
          name: cj.metadata?.name ?? 'unknown',
          desiredReplicas: cj.status?.active?.length ?? 0,
          readyReplicas: cj.status?.active?.length ?? 0,
          availableReplicas: cj.status?.active?.length ?? 0,
          containers: mapContainers(cj.spec?.jobTemplate?.spec?.template?.spec?.containers),
          schedule: cj.spec?.schedule ?? null,
          suspended: cj.spec?.suspend ?? false,
          revision: null,
          createdAt: toIso(cj.metadata?.creationTimestamp),
        });
      }

      return workloads.sort(
        (a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name),
      );
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao listar workloads');
    }
  }

  async scaleWorkload(kind: K8sWorkloadKind, namespace: string, name: string, replicas: number): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, kind);
    const { apps } = this.provider.requireClients();
    const opts = setHeaderOptions('Content-Type', PatchStrategy.MergePatch);

    try {
      if (kind === 'deployment') {
        await apps.patchNamespacedDeploymentScale({ namespace: ns, name: safeName, body: { spec: { replicas } } }, opts);
      } else if (kind === 'statefulset') {
        await apps.patchNamespacedStatefulSetScale({ namespace: ns, name: safeName, body: { spec: { replicas } } }, opts);
      } else {
        throw new ValidationError(`Escala manual não se aplica a recursos do tipo ${kind}.`);
      }
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao escalar ${kind}/${safeName}`);
    }
  }

  async restartWorkload(kind: K8sWorkloadKind, namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, kind);
    const { apps } = this.provider.requireClients();
    const opts = setHeaderOptions('Content-Type', PatchStrategy.StrategicMergePatch);
    const patchBody = {
      spec: {
        template: {
          metadata: {
            annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() },
          },
        },
      },
    };

    try {
      if (kind === 'deployment') {
        await apps.patchNamespacedDeployment({ namespace: ns, name: safeName, body: patchBody }, opts);
      } else if (kind === 'statefulset') {
        await apps.patchNamespacedStatefulSet({ namespace: ns, name: safeName, body: patchBody }, opts);
      } else if (kind === 'daemonset') {
        await apps.patchNamespacedDaemonSet({ namespace: ns, name: safeName, body: patchBody }, opts);
      } else {
        throw new ValidationError(`Rollout restart não se aplica a ${kind}.`);
      }
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao reiniciar ${kind}/${safeName}`);
    }
  }

  async updateImage(
    kind: K8sWorkloadKind,
    namespace: string,
    name: string,
    containerName: string,
    image: string,
  ): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, kind);
    const safeContainer = assertValidK8sName(containerName, 'container');
    const safeImage = assertValidOciImage(image);
    const { apps } = this.provider.requireClients();
    const opts = setHeaderOptions('Content-Type', PatchStrategy.StrategicMergePatch);
    const patchBody = {
      spec: {
        template: {
          spec: {
            containers: [{ name: safeContainer, image: safeImage }],
          },
        },
      },
    };

    try {
      if (kind === 'deployment') {
        await apps.patchNamespacedDeployment({ namespace: ns, name: safeName, body: patchBody }, opts);
      } else if (kind === 'statefulset') {
        await apps.patchNamespacedStatefulSet({ namespace: ns, name: safeName, body: patchBody }, opts);
      } else if (kind === 'daemonset') {
        await apps.patchNamespacedDaemonSet({ namespace: ns, name: safeName, body: patchBody }, opts);
      } else {
        throw new ValidationError(`Atualização de imagem não suportada diretamente para ${kind}.`);
      }
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao atualizar imagem em ${kind}/${safeName}`);
    }
  }

  async listDeploymentRevisions(namespace: string, name: string): Promise<K8sWorkloadRevision[]> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'deployment');
    const { apps } = this.provider.requireClients();

    try {
      const [dep, rsList] = await Promise.all([
        apps.readNamespacedDeployment({ namespace: ns, name: safeName }),
        apps.listNamespacedReplicaSet({ namespace: ns }),
      ]);

      const currentRev = Number.parseInt(
        dep.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? '0',
        10,
      );

      const owned = (rsList.items ?? [])
        .filter((rs) =>
          (rs.metadata?.ownerReferences ?? []).some(
            (ref) => ref.kind === 'Deployment' && ref.name === safeName,
          ),
        )
        .map((rs) => {
          const rev = Number.parseInt(
            rs.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? '0',
            10,
          );
          return {
            revision: rev,
            replicaSetName: rs.metadata?.name ?? 'unknown',
            images: (rs.spec?.template?.spec?.containers ?? []).map((c) => c.image ?? ''),
            createdAt: toIso(rs.metadata?.creationTimestamp),
            isCurrent: rev === currentRev,
          };
        })
        .filter((r) => r.revision > 0)
        .sort((a, b) => b.revision - a.revision);

      return owned;
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao obter revisões de deployment/${safeName}`);
    }
  }

  async rollbackDeployment(namespace: string, name: string, targetRevision?: number): Promise<{ rolledBackTo: number }> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'deployment');
    const { apps } = this.provider.requireClients();

    try {
      const [dep, rsList] = await Promise.all([
        apps.readNamespacedDeployment({ namespace: ns, name: safeName }),
        apps.listNamespacedReplicaSet({ namespace: ns }),
      ]);

      const currentRev = Number.parseInt(
        dep.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? '0',
        10,
      );

      const owned = (rsList.items ?? [])
        .filter((rs) =>
          (rs.metadata?.ownerReferences ?? []).some(
            (ref) => ref.kind === 'Deployment' && ref.name === safeName,
          ),
        )
        .map((rs) => ({
          rev: Number.parseInt(
            rs.metadata?.annotations?.['deployment.kubernetes.io/revision'] ?? '0',
            10,
          ),
          rs,
        }))
        .filter((item) => item.rev > 0)
        .sort((a, b) => b.rev - a.rev);

      const chosen = targetRevision
        ? owned.find((i) => i.rev === targetRevision)
        : owned.find((i) => i.rev < currentRev);

      if (!chosen?.rs.spec?.template) {
        throw new NotFoundError('Nenhuma revisão anterior encontrada para rollback.');
      }

      // Remove pod-template-hash antes de reaplicar o template
      const templateCopy = structuredClone(chosen.rs.spec.template);
      if (templateCopy.metadata?.labels) {
        delete templateCopy.metadata.labels['pod-template-hash'];
      }

      // Usa replaceNamespacedDeployment para substituir spec.template integralmente
      // (evitando que StrategicMergePatch retenha labels/env/annotations de revisões mais novas)
      const updatedDep = structuredClone(dep);
      if (!updatedDep.spec) {
        throw new NotFoundError(`Spec ausente em deployment/${safeName}.`);
      }
      updatedDep.spec.template = templateCopy;
      await apps.replaceNamespacedDeployment({
        namespace: ns,
        name: safeName,
        body: updatedDep,
      });

      return { rolledBackTo: chosen.rev };
    } catch (err) {
      throw normalizeK8sError(err, `Falha no rollback de deployment/${safeName}`);
    }
  }

  async listPods(namespace?: string): Promise<K8sPod[]> {
    if (!this.provider.isAvailable()) return [];
    const { core, metrics } = this.provider.requireClients();
    const ns =
      namespace && namespace !== 'all' ? assertValidK8sName(namespace, 'namespace') : undefined;

    try {
      const [podsRes, metricsRes] = await Promise.all([
        ns ? core.listNamespacedPod({ namespace: ns }) : core.listPodForAllNamespaces(),
        metrics.getPodMetrics(ns).catch(() => ({ items: [] })),
      ]);

      const metricMap = new Map<string, { cpu: string; mem: string }>();
      for (const m of metricsRes.items ?? []) {
        metricMap.set(`${m.metadata.namespace}/${m.metadata.name}`, sumPodUsage(m.containers ?? []));
      }

      return (podsRes.items ?? [])
        .map((p) => {
          const pNs = p.metadata?.namespace ?? 'default';
          const pName = p.metadata?.name ?? 'unknown';
          return mapPodSummary(p, metricMap.get(`${pNs}/${pName}`));
        })
        .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name));
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao listar pods');
    }
  }

  async describePod(namespace: string, name: string): Promise<K8sPodDescribe> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'pod');
    const { core, metrics } = this.provider.requireClients();

    try {
      const [podRaw, eventsRes, metricsRes] = await Promise.all([
        core.readNamespacedPod({ namespace: ns, name: safeName }),
        core.listNamespacedEvent({
          namespace: ns,
          fieldSelector: `involvedObject.name=${safeName},involvedObject.kind=Pod`,
        }),
        metrics.getPodMetrics(ns).catch(() => ({ items: [] })),
      ]);

      const podMetric = (metricsRes.items ?? []).find(
        (m) => m.metadata.namespace === ns && m.metadata.name === safeName,
      );
      const podSummary = mapPodSummary(
        podRaw,
        podMetric ? sumPodUsage(podMetric.containers ?? []) : undefined,
      );

      const volumes = (podRaw.spec?.volumes ?? []).map((v) => {
        const sourceType = Object.keys(v).find((k) => k !== 'name') ?? 'unknown';
        return { name: v.name, sourceType };
      });

      return {
        pod: podSummary,
        labels: podRaw.metadata?.labels ?? {},
        annotationsCount: Object.keys(podRaw.metadata?.annotations ?? {}).length,
        serviceAccount: podRaw.spec?.serviceAccountName ?? null,
        hostNetwork: Boolean(podRaw.spec?.hostNetwork),
        qosClass: podRaw.status?.qosClass ?? null,
        conditions: (podRaw.status?.conditions ?? []).map((c) => ({
          type: c.type,
          status: c.status,
          reason: c.reason ?? null,
          message: c.message ?? null,
        })),
        volumes,
        events: (eventsRes.items ?? []).map((ev) => ({
          uid: ev.metadata?.uid ?? `${ev.metadata?.name}-${ev.count ?? 1}`,
          namespace: ns,
          type: ev.type ?? 'Normal',
          reason: ev.reason ?? 'Event',
          message: ev.message ?? '',
          involvedKind: ev.involvedObject?.kind ?? 'Pod',
          involvedName: safeName,
          count: ev.count ?? 1,
          lastTimestamp: toIso(ev.lastTimestamp ?? ev.eventTime ?? ev.metadata?.creationTimestamp),
        })),
      };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao inspecionar pod ${ns}/${safeName}`);
    }
  }

  async deletePod(namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'pod');
    const { core } = this.provider.requireClients();
    try {
      await core.deleteNamespacedPod({ namespace: ns, name: safeName });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir pod ${ns}/${safeName}`);
    }
  }

  async getPodLogs(
    namespace: string,
    name: string,
    container?: string,
    tailLines = 200,
    timestamps = true,
    previous = false,
  ): Promise<string> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'pod');
    const safeContainer = container ? assertValidK8sName(container, 'container') : undefined;
    const boundedTail = Math.max(10, Math.min(2000, tailLines));
    const { core } = this.provider.requireClients();

    try {
      return await core.readNamespacedPodLog({
        namespace: ns,
        name: safeName,
        container: safeContainer,
        tailLines: boundedTail,
        timestamps,
        previous,
      });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao ler logs de ${ns}/${safeName}`);
    }
  }

  async deleteWorkload(kind: K8sWorkloadKind, namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, kind);
    const { apps, batch } = this.provider.requireClients();
    try {
      if (kind === 'deployment') {
        await apps.deleteNamespacedDeployment({ namespace: ns, name: safeName });
      } else if (kind === 'statefulset') {
        await apps.deleteNamespacedStatefulSet({ namespace: ns, name: safeName });
      } else if (kind === 'daemonset') {
        await apps.deleteNamespacedDaemonSet({ namespace: ns, name: safeName });
      } else {
        await batch.deleteNamespacedCronJob({ namespace: ns, name: safeName });
      }
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir ${kind}/${ns}/${safeName}`);
    }
  }

  async listJobs(namespace?: string): Promise<K8sJob[]> {
    if (!this.provider.isAvailable()) return [];
    const { batch } = this.provider.requireClients();
    const ns = namespace ? assertValidK8sName(namespace, 'namespace') : undefined;
    try {
      const res = ns
        ? await batch.listNamespacedJob({ namespace: ns })
        : await batch.listJobForAllNamespaces();

      return (res.items ?? [])
        .map((j) => {
          const active = j.status?.active ?? 0;
          const succeeded = j.status?.succeeded ?? 0;
          const failed = j.status?.failed ?? 0;
          const status: K8sJob['status'] =
            active > 0 ? 'Active' : succeeded > 0 ? 'Succeeded' : failed > 0 ? 'Failed' : 'Pending';
          const ownerCron = j.metadata?.ownerReferences?.find((r) => r.kind === 'CronJob')?.name ?? null;
          return {
            namespace: j.metadata?.namespace ?? 'default',
            name: j.metadata?.name ?? 'unknown',
            status,
            completions: j.spec?.completions ?? null,
            succeeded,
            failed,
            active,
            ownerCronJob: ownerCron,
            startTime: toIso(j.status?.startTime ?? j.metadata?.creationTimestamp),
            completionTime: toIso(j.status?.completionTime),
          };
        })
        .sort((a, b) => (b.startTime ?? '').localeCompare(a.startTime ?? ''));
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao listar Jobs');
    }
  }

  async triggerCronJob(namespace: string, name: string): Promise<{ jobName: string }> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'cronjob');
    const { batch } = this.provider.requireClients();
    try {
      const cj = await batch.readNamespacedCronJob({ namespace: ns, name: safeName });
      if (!cj.spec?.jobTemplate?.spec) {
        throw new NotFoundError(`jobTemplate ausente no CronJob ${ns}/${safeName}.`);
      }
      const suffix = Math.floor(Date.now() / 1000).toString(36);
      const jobName = `${safeName.slice(0, 48)}-manual-${suffix}`;
      await batch.createNamespacedJob({
        namespace: ns,
        body: {
          apiVersion: 'batch/v1',
          kind: 'Job',
          metadata: {
            name: jobName,
            namespace: ns,
            annotations: { 'cronjob.kubernetes.io/instantiate': 'manual' },
          },
          spec: structuredClone(cj.spec.jobTemplate.spec),
        },
      });
      return { jobName };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao disparar CronJob ${ns}/${safeName}`);
    }
  }

  async toggleCronJobSuspend(namespace: string, name: string, suspended: boolean): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'cronjob');
    const { batch } = this.provider.requireClients();
    const opts = setHeaderOptions('Content-Type', PatchStrategy.MergePatch);
    try {
      await batch.patchNamespacedCronJob(
        { namespace: ns, name: safeName, body: { spec: { suspend: suspended } } },
        opts,
      );
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao atualizar suspend em CronJob ${ns}/${safeName}`);
    }
  }

  async deleteJob(namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'job');
    const { batch } = this.provider.requireClients();
    try {
      await batch.deleteNamespacedJob({ namespace: ns, name: safeName, propagationPolicy: 'Background' });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir Job ${ns}/${safeName}`);
    }
  }
}
