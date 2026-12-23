import type {
  BucketConnectionPublic,
  GarageKeySecret,
  GarageKeyUpdate,
  GarageOverview,
  GaragePermissionsBody,
  GaragePublishResult,
  GarageQuotasBody,
  GarageServer,
  GarageServerInput,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

type Ok = { ok: boolean };
const SERVERS = '/api/garage/servers';
const serverUrl = (id: string) => `${SERVERS}/${encodeURIComponent(id)}`;

export const garageApi = {
  listServers: () => apiClient.get<GarageServer[]>(SERVERS),
  saveServer: (body: GarageServerInput, id?: string) =>
    id
      ? apiClient.put<GarageServer>(serverUrl(id), body)
      : apiClient.post<GarageServer>(SERVERS, body),
  removeServer: (id: string) => apiClient.delete<Ok>(serverUrl(id)),
};

export function garageServerApi(serverId: string) {
  const base = serverUrl(serverId);
  const bucketUrl = (id: string) => `${base}/buckets/${encodeURIComponent(id)}`;
  const keyUrl = (id: string) => `${base}/keys/${encodeURIComponent(id)}`;
  return {
    overview: () => apiClient.get<GarageOverview>(`${base}/overview`),

    createBucket: (name: string) =>
      apiClient.post<{ connected: boolean }>(`${base}/buckets`, { name }),
    deleteBucket: (id: string) => apiClient.delete<Ok>(bucketUrl(id)),
    setQuotas: (id: string, body: GarageQuotasBody) =>
      apiClient.put<Ok>(`${bucketUrl(id)}/quotas`, body),
    addAlias: (id: string, alias: string) =>
      apiClient.post<Ok>(`${bucketUrl(id)}/aliases`, { alias }),
    removeAlias: (id: string, alias: string) =>
      apiClient.delete<Ok>(`${bucketUrl(id)}/aliases/${encodeURIComponent(alias)}`),
    setPermissions: (id: string, body: GaragePermissionsBody) =>
      apiClient.put<Ok>(`${bucketUrl(id)}/permissions`, body),
    connect: (id: string, readOnly: boolean) =>
      apiClient.post<BucketConnectionPublic>(`${bucketUrl(id)}/connect`, { readOnly }),
    publish: (id: string, subdomain: string) =>
      apiClient.post<GaragePublishResult>(`${bucketUrl(id)}/publish`, { subdomain }),
    unpublish: (id: string) => apiClient.post<Ok>(`${bucketUrl(id)}/unpublish`),

    createKey: (name: string, canCreateBuckets: boolean) =>
      apiClient.post<GarageKeySecret>(`${base}/keys`, { name, canCreateBuckets }),
    updateKey: (id: string, body: GarageKeyUpdate) => apiClient.put<Ok>(keyUrl(id), body),
    revealSecret: (id: string) => apiClient.post<GarageKeySecret>(`${keyUrl(id)}/reveal`),
    deleteKey: (id: string) => apiClient.delete<Ok>(keyUrl(id)),
  };
}

export type GarageServerApi = ReturnType<typeof garageServerApi>;
