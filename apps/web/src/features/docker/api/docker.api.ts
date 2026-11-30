import type {
  DockerContainer,
  DockerContainerAction,
  DockerContainerInspect,
  DockerCreateContainerBody,
  DockerCreateNetworkBody,
  DockerCreateVolumeBody,
  DockerImage,
  DockerNetwork,
  DockerOverview,
  DockerPruneResult,
  DockerPruneTarget,
  DockerRegistryLoginBody,
  DockerSaveStackBody,
  DockerStack,
  DockerStackAction,
  DockerStackFilesResponse,
  DockerStackTemplate,
  DockerVolume,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const dockerApi = {
  getOverview: () => apiClient.get<DockerOverview>('/api/docker/overview'),

  getContainers: () => apiClient.get<DockerContainer[]>('/api/docker/containers'),
  createContainer: (body: DockerCreateContainerBody) =>
    apiClient.post<{ id: string; name: string }>('/api/docker/containers/create', body),
  inspectContainer: (id: string) =>
    apiClient.get<DockerContainerInspect>(`/api/docker/containers/${encodeURIComponent(id)}/inspect`),
  containerAction: (id: string, action: DockerContainerAction) =>
    apiClient.post<{ ok: boolean }>(
      `/api/docker/containers/${encodeURIComponent(id)}/${action}`,
    ),
  removeContainer: (id: string, force = false) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/docker/containers/${encodeURIComponent(id)}?force=${force ? 'true' : 'false'}`,
    ),

  getImages: () => apiClient.get<DockerImage[]>('/api/docker/images'),
  pullImage: (image: string) =>
    apiClient.post<{ image: string; ok: boolean }>('/api/docker/images/pull', { image }),
  removeImage: (id: string, force = false) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/docker/images/${encodeURIComponent(id)}?force=${force ? 'true' : 'false'}`,
    ),

  registryLogin: (body: DockerRegistryLoginBody) =>
    apiClient.post<{ ok: boolean; message: string }>('/api/docker/registries/login', body),

  getVolumes: () => apiClient.get<DockerVolume[]>('/api/docker/volumes'),
  createVolume: (body: DockerCreateVolumeBody) =>
    apiClient.post<DockerVolume>('/api/docker/volumes', body),
  removeVolume: (name: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/docker/volumes/${encodeURIComponent(name)}`),

  getNetworks: () => apiClient.get<DockerNetwork[]>('/api/docker/networks'),
  createNetwork: (body: DockerCreateNetworkBody) =>
    apiClient.post<{ id: string; name: string }>('/api/docker/networks', body),
  removeNetwork: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/docker/networks/${encodeURIComponent(id)}`),

  prune: (target: DockerPruneTarget) =>
    apiClient.post<DockerPruneResult>('/api/docker/prune', { target }),

  getTemplates: () => apiClient.get<DockerStackTemplate[]>('/api/docker/templates'),
  getStacks: () => apiClient.get<DockerStack[]>('/api/docker/stacks'),
  getStackFiles: (name: string) =>
    apiClient.get<DockerStackFilesResponse>(`/api/docker/stacks/${encodeURIComponent(name)}/files`),
  saveStack: (body: DockerSaveStackBody) =>
    apiClient.post<DockerStackFilesResponse>('/api/docker/stacks', body),
  stackAction: (name: string, action: DockerStackAction) =>
    apiClient.post<{ ok: boolean; output: string }>(
      `/api/docker/stacks/${encodeURIComponent(name)}/${action}`,
    ),
  deleteStack: (name: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/docker/stacks/${encodeURIComponent(name)}`),
};
