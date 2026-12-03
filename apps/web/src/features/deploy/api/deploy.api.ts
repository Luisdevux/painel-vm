import type {
  DeployCatalogResponse,
  DeployRuntime,
  LaunchAppRequest,
  LaunchAppResponse,
  ManagedAppSummary,
  PreviewAppResponse,
  UndeployAppRequest,
  UndeployAppResponse,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const deployApi = {
  getCatalog: () => apiClient.get<DeployCatalogResponse>('/api/deploy/catalog'),
  listManagedApps: () => apiClient.get<ManagedAppSummary[]>('/api/deploy/apps'),
  generateSecret: () => apiClient.post<{ secret: string }>('/api/deploy/generate-secret'),
  preview: (body: LaunchAppRequest) => apiClient.post<PreviewAppResponse>('/api/deploy/preview', body),
  launch: (body: LaunchAppRequest) => apiClient.post<LaunchAppResponse>('/api/deploy/launch', body),
  undeploy: (runtime: DeployRuntime, id: string, body: UndeployAppRequest) =>
    apiClient.delete<UndeployAppResponse>(
      `/api/deploy/apps/${runtime}/${encodeURIComponent(id)}`,
      { body },
    ),
};
