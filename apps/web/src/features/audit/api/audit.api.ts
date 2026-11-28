import type { AuditListResponse } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const auditApi = {
  list: (limit = 100) => apiClient.get<AuditListResponse>(`/api/audit?limit=${limit}`),
};
