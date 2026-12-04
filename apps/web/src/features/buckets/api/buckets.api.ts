import type {
  BucketConnectionInput,
  BucketConnectionPublic,
  BucketListObjectsResponse,
  BucketObjectMetadata,
  BucketPresignResponse,
  BucketTestConnectionInput,
  BucketTestConnectionResult,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';
import { uploadMultipartWithProgress } from '@/features/files/api/files.api';

export const bucketsApi = {
  listConnections: () => apiClient.get<BucketConnectionPublic[]>('/api/buckets/connections'),

  saveConnection: (body: BucketConnectionInput) =>
    apiClient.post<BucketConnectionPublic>('/api/buckets/connections', body),

  deleteConnection: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/buckets/connections/${encodeURIComponent(id)}`),

  testConnection: (body: BucketTestConnectionInput) =>
    apiClient.post<BucketTestConnectionResult>('/api/buckets/connections/test', body),

  listObjects: (
    connectionId: string,
    opts?: { prefix?: string; continuationToken?: string; maxKeys?: number },
  ) => {
    const q = new URLSearchParams();
    if (opts?.prefix) q.set('prefix', opts.prefix);
    if (opts?.continuationToken) q.set('continuationToken', opts.continuationToken);
    if (opts?.maxKeys) q.set('maxKeys', String(opts.maxKeys));
    const qs = q.toString();
    return apiClient.get<BucketListObjectsResponse>(
      `/api/buckets/${encodeURIComponent(connectionId)}/objects${qs ? `?${qs}` : ''}`,
    );
  },

  headObject: (connectionId: string, key: string) =>
    apiClient.get<BucketObjectMetadata>(
      `/api/buckets/${encodeURIComponent(connectionId)}/head?key=${encodeURIComponent(key)}`,
    ),

  downloadUrl: (connectionId: string, key: string) =>
    `/api/buckets/${encodeURIComponent(connectionId)}/download?key=${encodeURIComponent(key)}`,

  previewUrl: (connectionId: string, key: string) =>
    `/api/buckets/${encodeURIComponent(connectionId)}/preview?key=${encodeURIComponent(key)}`,

  uploadFile: (
    connectionId: string,
    prefix: string,
    file: File,
    onProgress?: (percent: number) => void,
  ) => {
    const q = prefix ? `?prefix=${encodeURIComponent(prefix)}` : '';
    return uploadMultipartWithProgress<{ key: string; sizeBytes: number; contentType: string }>(
      `/api/buckets/${encodeURIComponent(connectionId)}/upload${q}`,
      file,
      onProgress,
    );
  },

  createFolder: (connectionId: string, prefix: string) =>
    apiClient.post<{ prefix: string }>(
      `/api/buckets/${encodeURIComponent(connectionId)}/mkdir`,
      { prefix },
    ),

  renameObject: (connectionId: string, fromKey: string, toKey: string) =>
    apiClient.post<{ fromKey: string; toKey: string }>(
      `/api/buckets/${encodeURIComponent(connectionId)}/rename`,
      { fromKey, toKey },
    ),

  deleteObject: (connectionId: string, key: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/buckets/${encodeURIComponent(connectionId)}/objects?key=${encodeURIComponent(key)}`,
    ),

  deleteBatch: (connectionId: string, keys: string[]) =>
    apiClient.post<{ deleted: number; errors: Array<{ key: string; message: string }> }>(
      `/api/buckets/${encodeURIComponent(connectionId)}/objects/delete-batch`,
      { keys },
    ),

  presignObject: (connectionId: string, key: string, expiresInSeconds = 900) =>
    apiClient.post<BucketPresignResponse>(
      `/api/buckets/${encodeURIComponent(connectionId)}/presign`,
      { key, expiresInSeconds },
    ),
};
