import type { HostMetricSnapshot, SystemStatus } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const overviewApi = {
  getSystemStatus: () => apiClient.get<SystemStatus>('/api/system/status'),
  getLatestMetrics: () => apiClient.get<HostMetricSnapshot>('/api/metrics/latest'),
};
