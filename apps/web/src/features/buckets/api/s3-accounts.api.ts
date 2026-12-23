import type { S3Account, S3AccountBucket, S3AccountInput } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

type Ok = { ok: boolean };
const BASE = '/api/s3-accounts';
const accountUrl = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
const bucketUrl = (id: string, bucket: string) =>
  `${accountUrl(id)}/buckets/${encodeURIComponent(bucket)}`;

export const s3AccountsApi = {
  list: () => apiClient.get<S3Account[]>(BASE),
  save: (body: S3AccountInput, id?: string) =>
    id ? apiClient.put<S3Account>(accountUrl(id), body) : apiClient.post<S3Account>(BASE, body),
  remove: (id: string) => apiClient.delete<Ok>(accountUrl(id)),

  listBuckets: (id: string) => apiClient.get<S3AccountBucket[]>(`${accountUrl(id)}/buckets`),
  createBucket: (id: string, name: string) =>
    apiClient.post<{ connected: boolean }>(`${accountUrl(id)}/buckets`, { name }),
  deleteBucket: (id: string, bucket: string) => apiClient.delete<Ok>(bucketUrl(id, bucket)),
  openBucket: (id: string, bucket: string) =>
    apiClient.post<{ connectionId: string }>(`${bucketUrl(id, bucket)}/open`),
};
