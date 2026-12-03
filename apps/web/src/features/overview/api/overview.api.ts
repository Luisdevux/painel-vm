import type {
  HostMetricSnapshot,
  PanelPreferences,
  SystemStatus,
  UpdatePanelPreferencesBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const overviewApi = {
  getSystemStatus: () => apiClient.get<SystemStatus>('/api/system/status'),
  getLatestMetrics: () => apiClient.get<HostMetricSnapshot>('/api/metrics/latest'),
  getPreferences: () => apiClient.get<PanelPreferences>('/api/system/preferences'),
  updatePreferences: (body: UpdatePanelPreferencesBody) =>
    apiClient.put<PanelPreferences>('/api/system/preferences', body),
};
