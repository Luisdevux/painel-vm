import type {
  ApplyYamlBody,
  ApplyYamlResult,
  CreateIngressBody,
  CreateNamespaceBody,
  K8sClusterOverview,
  K8sConfigMap,
  K8sEvent,
  K8sIngress,
  K8sNamespaceSummary,
  K8sPod,
  K8sPodDescribe,
  K8sPvc,
  K8sSecretRevealed,
  K8sSecretSummary,
  K8sService,
  K8sWorkload,
  K8sWorkloadKind,
  K8sWorkloadRevision,
  K8sYamlQuery,
  UpsertKeyValueBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

function nsQuery(ns?: string) {
  return ns && ns !== 'all' ? `?ns=${encodeURIComponent(ns)}` : '';
}

export const k8sApi = {
  getOverview: () => apiClient.get<K8sClusterOverview>('/api/k8s/overview'),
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
  getDeploymentRevisions: (ns: string, name: string) =>
    apiClient.get<K8sWorkloadRevision[]>(
      `/api/k8s/deployments/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/revisions`,
    ),
  rollbackDeployment: (ns: string, name: string, revision?: number) =>
    apiClient.post<{ rolledBackTo: number }>(
      `/api/k8s/deployments/${encodeURIComponent(ns)}/${encodeURIComponent(name)}/rollback`,
      revision ? { revision } : {},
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
  getIngresses: (ns?: string) => apiClient.get<K8sIngress[]>(`/api/k8s/ingresses${nsQuery(ns)}`),
  createIngress: (ns: string, body: CreateIngressBody) =>
    apiClient.post<K8sIngress>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/ingresses`, body),
  deleteIngress: (ns: string, name: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/ingresses/${encodeURIComponent(name)}`,
    ),

  getConfigMaps: (ns: string) =>
    apiClient.get<K8sConfigMap[]>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/configmaps`),
  updateConfigMap: (ns: string, name: string, body: UpsertKeyValueBody) =>
    apiClient.put<{ ok: boolean; restartedWorkloads: string[] }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/configmaps/${encodeURIComponent(name)}`,
      body,
    ),

  getSecrets: (ns: string) =>
    apiClient.get<K8sSecretSummary[]>(`/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets`),
  revealSecret: (ns: string, name: string) =>
    apiClient.post<K8sSecretRevealed>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets/${encodeURIComponent(name)}/reveal`,
    ),
  updateSecret: (ns: string, name: string, body: UpsertKeyValueBody) =>
    apiClient.put<{ ok: boolean; restartedWorkloads: string[] }>(
      `/api/k8s/namespaces/${encodeURIComponent(ns)}/secrets/${encodeURIComponent(name)}`,
      body,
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
  applyYaml: (body: ApplyYamlBody) => apiClient.post<ApplyYamlResult>('/api/k8s/yaml/apply', body),
};
