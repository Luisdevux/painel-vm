import type {
  BackupPolicy,
  BackupRun,
  BackupS3ConfigInput,
  BackupS3ConfigPublic,
  BackupsOverview,
  RemoteBackupObject,
  RestoreBackupBody,
  UpsertBackupPolicyBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const backupsApi = {
  getOverview: () => apiClient.get<BackupsOverview>('/api/backups/overview'),
  saveS3Config: (body: BackupS3ConfigInput) =>
    apiClient.put<BackupS3ConfigPublic>('/api/backups/s3', body),
  testS3Connection: () =>
    apiClient.post<{ ok: boolean; message: string; objectsFound: number }>('/api/backups/s3/test'),
  savePolicy: (body: UpsertBackupPolicyBody) =>
    apiClient.post<BackupPolicy>('/api/backups/policies', body),
  deletePolicy: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/backups/policies/${encodeURIComponent(id)}`),
  runPolicy: (id: string) =>
    apiClient.post<BackupRun>(`/api/backups/policies/${encodeURIComponent(id)}/run`),
  listRemote: () => apiClient.get<RemoteBackupObject[]>('/api/backups/remote'),
  downloadRemoteUrl: (key: string) =>
    `/api/backups/remote/download?key=${encodeURIComponent(key)}`,
  deleteRemote: (key: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/backups/remote?key=${encodeURIComponent(key)}`),
  restoreRemote: (body: RestoreBackupBody) =>
    apiClient.post<{ ok: boolean; restoredTo: string; sizeBytes: number }>(
      '/api/backups/restore',
      body,
    ),
};
