import type {
  DatabaseInspect,
  DatabaseInstance,
  DatabaseModel,
  DatabaseQueryBody,
  DatabaseQueryResult,
  DatabaseSchemaResponse,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const databasesApi = {
  listInstances: () => apiClient.get<DatabaseInstance[]>('/api/databases/instances'),
  inspectInstance: (id: string) =>
    apiClient.get<DatabaseInspect>(`/api/databases/instances/${encodeURIComponent(id)}/inspect`),
  browseSchema: (
    id: string,
    opts?: { db?: string; pattern?: string; cursor?: string },
  ) => {
    const params = new URLSearchParams();
    if (opts?.db) params.set('db', opts.db);
    if (opts?.pattern) params.set('pattern', opts.pattern);
    if (opts?.cursor) params.set('cursor', opts.cursor);
    const qs = params.toString();
    return apiClient.get<DatabaseSchemaResponse>(
      `/api/databases/instances/${encodeURIComponent(id)}/schema${qs ? `?${qs}` : ''}`,
    );
  },
  describeModel: (id: string, db: string) =>
    apiClient.get<DatabaseModel>(
      `/api/databases/instances/${encodeURIComponent(id)}/model?db=${encodeURIComponent(db)}`,
    ),
  runReadOnlyQuery: (id: string, body: DatabaseQueryBody) =>
    apiClient.post<DatabaseQueryResult>(
      `/api/databases/instances/${encodeURIComponent(id)}/query`,
      body,
    ),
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
