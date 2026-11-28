import type { HostMetricSnapshot, MetricsHistoryResponse, MetricsRange, SystemStatus } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const overviewApi = {
  getSystemStatus: () => apiClient.get<SystemStatus>('/api/system/status'),
  getLatestMetrics: () => apiClient.get<HostMetricSnapshot>('/api/metrics/latest'),
  getMetricsHistory: (range: MetricsRange) =>
    apiClient.get<MetricsHistoryResponse>(`/api/metrics/history?range=${encodeURIComponent(range)}`),
};
