import type {
  CloudflareTunnelStatus,
  CreateHealthCheckBody,
  DiskCleanupBody,
  DiskCleanupResult,
  DiskOverview,
  HealthCheckListResponse,
  HealthCheckTargetView,
  MetricsHistoryResponse,
  MetricsRange,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const monitoringApi = {
  getHistory: (range: MetricsRange) =>
    apiClient.get<MetricsHistoryResponse>(`/api/metrics/history?range=${encodeURIComponent(range)}`),
  getDisk: () => apiClient.get<DiskOverview>('/api/monitoring/disk'),
  cleanupDisk: (body: DiskCleanupBody) =>
    apiClient.post<DiskCleanupResult>('/api/monitoring/disk/cleanup', body),
  getCloudflare: () => apiClient.get<CloudflareTunnelStatus>('/api/monitoring/cloudflare'),
  getHealthChecks: () => apiClient.get<HealthCheckListResponse>('/api/monitoring/health-checks'),
  createHealthCheck: (body: CreateHealthCheckBody) =>
    apiClient.post<HealthCheckTargetView>('/api/monitoring/health-checks', body),
  deleteHealthCheck: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/monitoring/health-checks/${id}`),
  runHealthChecks: () => apiClient.post<HealthCheckListResponse>('/api/monitoring/health-checks/run'),
};
