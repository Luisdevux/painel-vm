import type {
  ApplyYamlBody,
  ApplyYamlResult,
  CreateIngressBody,
  CreateNamespaceBody,
  K8sClusterInsights,
  K8sClusterOverview,
  K8sConfigMap,
  K8sCreateKeyValueResourceBody,
  K8sCreatePullSecretBody,
  K8sEvent,
  K8sIngress,
  K8sJob,
  K8sNamespaceSummary,
  K8sPod,
  K8sPodDescribe,
  K8sPvc,
  K8sSecretRevealed,
  K8sSecretSummary,
  K8sService,
  K8sStartPlan,
  K8sStartRun,
  K8sWorkload,
  K8sWorkloadKind,
  K8sWorkloadRef,
  K8sWorkloadRevision,
  K8sYamlDiffResponse,
  K8sYamlQuery,
  StartWorkloadBody,
  UpsertKeyValueBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

function nsQuery(ns?: string) {
  return ns && ns !== 'all' ? `?ns=${encodeURIComponent(ns)}` : '';
}

export const k8sApi = {
  getOverview: () => apiClient.get<K8sClusterOverview>('/api/k8s/overview'),
  getInsights: () => apiClient.get<K8sClusterInsights>('/api/k8s/insights'),
  cordonNode: (name: string, unschedulable: boolean) =>
    apiClient.post<{ ok: boolean }>(`/api/k8s/nodes/${encodeURIComponent(name)}/cordon`, {
      unschedulable,
    }),
  sqliteBackupUrl: () => '/api/k8s/backup/sqlite',
  kubeconfigUrl: () => '/api/k8s/kubeconfig',
  getEvents: (ns?: string, limit = 120) => {
    const q = new URLSearchParams({ limit: String(limit) });
    if (ns && ns !== 'all') q.set('ns', ns);
    return apiClient.get<K8sEvent[]>(`/api/k8s/events?${q.toString()}`);
  },
  createNamespace: (body: CreateNamespaceBody) =>
    apiClient.post<K8sNamespaceSummary>('/api/k8s/namespaces', body),
  deleteNamespace: (name: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/k8s/namespaces/${encodeURIComponent(name)}`),

  getWorkloads: (ns?: string) => apiClient.get<K8sWorkload[]>(`/api/k8s/workloads${nsQuery(ns)}`),
  getStartPlan: (ref: K8sWorkloadRef) =>
    apiClient.get<K8sStartPlan>(
      `/api/k8s/workloads/${ref.kind}/${encodeURIComponent(ref.namespace)}/${encodeURIComponent(ref.name)}/start-plan`,
    ),
  startWorkload: (ref: K8sWorkloadRef, body: StartWorkloadBody) =>
    apiClient.post<K8sStartRun>(
      `/api/k8s/workloads/${ref.kind}/${encodeURIComponent(ref.namespace)}/${encodeURIComponent(ref.name)}/start`,
      body,
    ),
  getStartRun: (id: string) =>
    apiClient.get<K8sStartRun>(`/api/k8s/start-runs/${encodeURIComponent(id)}`),
  scaleWorkload: (kind: K8sWorkloadKind, ns: string, name: string, replicas: number) =>
    apiClient.post<{ ok: boolean }>(
      `/api/k8s/workloads/${kind}/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/scale`,
      { replicas },
    ),
  restartWorkload: (kind: K8sWorkloadKind, ns: string, name: string) =>
    apiClient.post<{ ok: boolean }>(
      `/api/k8s/workloads/${kind}/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/restart`,
    ),
  updateWorkloadImage: (
    kind: K8sWorkloadKind,
    ns: string,
    name: string,
    containerName: string,
    image: string,
  ) =>
    apiClient.post<{ ok: boolean }>(
      `/api/k8s/workloads/${kind}/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/image`,
      { containerName, image },
    ),
  deleteWorkload: (kind: K8sWorkloadKind, ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/workloads/${kind}/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`,
    ),
  getDeploymentRevisions: (ns: string, name: string) =>
    apiClient.get<K8sWorkloadRevision[]>(
      `/api/k8s/deployments/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/revisions`,
    ),
  rollbackDeployment: (ns: string, name: string, revision?: number) =>
    apiClient.post<{ rolledBackTo: number }>(
      `/api/k8s/deployments/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/rollback`,
      revision ? { revision } : {},
    ),

  getJobs: (ns?: string) => apiClient.get<K8sJob[]>(`/api/k8s/jobs${nsQuery(ns)}`),
  triggerCronJob: (ns: string, name: string) =>
    apiClient.post<{ jobName: string }>(
      `/api/k8s/cronjobs/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/trigger`,
    ),
  toggleCronJobSuspend: (ns: string, name: string, suspended: boolean) =>
    apiClient.post<{ ok: boolean }>(
      `/api/k8s/cronjobs/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/suspend`,
      { suspended },
    ),
  deleteJob: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/jobs/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`,
    ),

  getPods: (ns?: string) => apiClient.get<K8sPod[]>(`/api/k8s/pods${nsQuery(ns)}`),
  describePod: (ns: string, name: string) =>
    apiClient.get<K8sPodDescribe>(
      `/api/k8s/pods/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/describe`,
    ),
  deletePod: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/pods/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`,
    ),

  getServices: (ns?: string) => apiClient.get<K8sService[]>(`/api/k8s/services${nsQuery(ns)}`),
  deleteService: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/services/${encodeURIComponent(name)}`,
    ),
  getIngresses: (ns?: string) => apiClient.get<K8sIngress[]>(`/api/k8s/ingresses${nsQuery(ns)}`),
  createIngress: (ns: string, body: CreateIngressBody) =>
    apiClient.post<K8sIngress>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/ingresses`, body),
  deleteIngress: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/ingresses/${encodeURIComponent(name)}`,
    ),

  getConfigMaps: (ns: string) =>
    apiClient.get<K8sConfigMap[]>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/configmaps`),
  createConfigMap: (ns: string, body: K8sCreateKeyValueResourceBody) =>
    apiClient.post<K8sConfigMap>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/configmaps`, body),
  updateConfigMap: (ns: string, name: string, body: UpsertKeyValueBody) =>
    apiClient.put<{ ok: boolean; restartedWorkloads: string[] }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/configmaps/${encodeURIComponent(name)}`,
      body,
    ),
  deleteConfigMap: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/configmaps/${encodeURIComponent(name)}`,
    ),

  getSecrets: (ns: string) =>
    apiClient.get<K8sSecretSummary[]>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets`),
  createSecret: (ns: string, body: K8sCreateKeyValueResourceBody) =>
    apiClient.post<K8sSecretSummary>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets`, body),
  createPullSecret: (ns: string, body: K8sCreatePullSecretBody) =>
    apiClient.post<K8sSecretSummary>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/pull-secrets`,
      body,
    ),
  revealSecret: (ns: string, name: string) =>
    apiClient.post<K8sSecretRevealed>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets/${encodeURIComponent(name)}/reveal`,
    ),
  updateSecret: (ns: string, name: string, body: UpsertKeyValueBody) =>
    apiClient.put<{ ok: boolean; restartedWorkloads: string[] }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets/${encodeURIComponent(name)}`,
      body,
    ),
  deleteSecret: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets/${encodeURIComponent(name)}`,
    ),

  getPvcs: (ns?: string) => apiClient.get<K8sPvc[]>(`/api/k8s/pvcs${nsQuery(ns)}`),
  deletePvc: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/pvcs/${encodeURIComponent(name)}`,
    ),
  deleteContainerImage: (imageId: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/k8s/images/${encodeURIComponent(imageId)}`),

  getResourceYaml: (q: K8sYamlQuery) =>
    apiClient.get<{ yaml: string }>(
      `/api/k8s/yaml?kind=${encodeURIComponent(q.kind)}&namespace=${encodeURIComponent(q.namespace)}&name=${encodeURIComponent(q.name)}`,
    ),
  diffYaml: (yaml: string) =>
    apiClient.post<K8sYamlDiffResponse>('/api/k8s/yaml/diff', { yaml }),
  applyYaml: (body: ApplyYamlBody) => apiClient.post<ApplyYamlResult>('/api/k8s/yaml/apply', body),
};
