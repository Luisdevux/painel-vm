import type { DatabaseInspect, DatabaseInstance } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const databasesApi = {
  listInstances: () => apiClient.get<DatabaseInstance[]>('/api/databases/instances'),
  inspectInstance: (id: string) =>
    apiClient.get<DatabaseInspect>(`/api/databases/instances/${encodeURIComponent(id)}/inspect`),
  dumpUrl: (id: string, db?: string) => {
    const q = db ? `?db=${encodeURIComponent(db)}` : '';
    return `/api/databases/instances/${encodeURIComponent(id)}/dump${q}`;
  },
  backupToS3: (id: string, databaseName?: string) =>
    apiClient.post<{ objectKey: string; sizeBytes: number; encrypted: boolean }>(
      `/api/databases/instances/${encodeURIComponent(id)}/backup-s3`,
      { databaseName: databaseName || undefined },
    ),
  restoreDump: (id: string, file: File, db?: string) => {
    const formData = new FormData();
    formData.append('file', file);
    const q = db ? `?db=${encodeURIComponent(db)}` : '';
    return apiClient.post<{ ok: boolean; message: string }>(
      `/api/databases/instances/${encodeURIComponent(id)}/restore${q}`,
      formData,
    );
  },
};
