import type { AuditListResponse, AuditStatus } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export interface AuditListParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: AuditStatus | '';
  elevated?: 'true' | 'false' | '';
  resource?: string;
}

export const auditApi = {
  list: (params: AuditListParams = {}) => {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.status) qs.set('status', params.status);
    if (params.elevated) qs.set('elevated', params.elevated);
    if (params.resource?.trim()) qs.set('resource', params.resource.trim());
    const query = qs.toString();
    return apiClient.get<AuditListResponse>(`/api/audit${query ? `?${query}` : ''}`);
  },
};
