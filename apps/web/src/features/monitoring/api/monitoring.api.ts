import type {
  AlertChannelTestResult,
  AlertChannelView,
  AlertRule,
  AlertsOverviewResponse,
  CloudflareApiConfigPublic,
  CloudflareDnsRecord,
  CloudflareTunnelRoute,
  CloudflareTunnelStatus,
  CreateAlertChannelBody,
  CreateAlertRuleBody,
  CreateCloudflareDnsBody,
  CreateHealthCheckBody,
  DiskCleanupBody,
  DiskCleanupResult,
  DiskOverview,
  HealthCheckHistoryRange,
  HealthCheckHistoryResponse,
  HealthCheckListResponse,
  HealthCheckTargetView,
  MetricsHistoryResponse,
  MetricsRange,
  PublishCloudflareAppBody,
  SaveCloudflareApiConfigBody,
  TopConsumersResponse,
  UpdateAlertChannelBody,
  UpdateAlertRuleBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const monitoringApi = {
  getHistory: (range: MetricsRange) =>
    apiClient.get<MetricsHistoryResponse>(`/api/metrics/history?range=${encodeURIComponent(range)}`),
  getTopConsumers: () => apiClient.get<TopConsumersResponse>('/api/metrics/top-consumers'),
  getDisk: () => apiClient.get<DiskOverview>('/api/monitoring/disk'),
  cleanupDisk: (body: DiskCleanupBody) =>
    apiClient.post<DiskCleanupResult>('/api/monitoring/disk/cleanup', body),
  getCloudflare: () => apiClient.get<CloudflareTunnelStatus>('/api/monitoring/cloudflare'),
  getCloudflareApiConfig: () =>
    apiClient.get<CloudflareApiConfigPublic>('/api/monitoring/cloudflare/api/config'),
  saveCloudflareApiConfig: (body: SaveCloudflareApiConfigBody) =>
    apiClient.put<CloudflareApiConfigPublic>('/api/monitoring/cloudflare/api/config', body),
  getCloudflareRoutes: () =>
    apiClient.get<{ configured: boolean; routes: CloudflareTunnelRoute[] }>(
      '/api/monitoring/cloudflare/api/routes',
    ),
  saveCloudflareRoutes: (routes: CloudflareTunnelRoute[]) =>
    apiClient.put<CloudflareTunnelRoute[]>('/api/monitoring/cloudflare/api/routes', { routes }),
  publishCloudflareApp: (body: PublishCloudflareAppBody) =>
    apiClient.post<{ routes: CloudflareTunnelRoute[]; dnsCreated: boolean; dnsMessage: string }>(
      '/api/monitoring/cloudflare/api/publish',
      body,
    ),
  getCloudflareDns: () =>
    apiClient.get<{ configured: boolean; records: CloudflareDnsRecord[] }>(
      '/api/monitoring/cloudflare/api/dns',
    ),
  createCloudflareDns: (body: CreateCloudflareDnsBody) =>
    apiClient.post<CloudflareDnsRecord>('/api/monitoring/cloudflare/api/dns', body),
  deleteCloudflareDns: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/monitoring/cloudflare/api/dns/${encodeURIComponent(id)}`),
  getHealthChecks: () => apiClient.get<HealthCheckListResponse>('/api/monitoring/health-checks'),
  getHealthCheckHistory: (id: string, range: HealthCheckHistoryRange) =>
    apiClient.get<HealthCheckHistoryResponse>(
      `/api/monitoring/health-checks/${encodeURIComponent(id)}/history?range=${encodeURIComponent(range)}`,
    ),
  createHealthCheck: (body: CreateHealthCheckBody) =>
    apiClient.post<HealthCheckTargetView>('/api/monitoring/health-checks', body),
  deleteHealthCheck: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/monitoring/health-checks/${id}`),
  runHealthChecks: () => apiClient.post<HealthCheckListResponse>('/api/monitoring/health-checks/run'),
  getAlerts: () => apiClient.get<AlertsOverviewResponse>('/api/monitoring/alerts'),
  evaluateAlerts: () => apiClient.post<AlertsOverviewResponse>('/api/monitoring/alerts/evaluate'),
  createAlertChannel: (body: CreateAlertChannelBody) =>
    apiClient.post<AlertChannelView>('/api/monitoring/alerts/channels', body),
  updateAlertChannel: (id: string, body: UpdateAlertChannelBody) =>
    apiClient.patch<AlertChannelView>(`/api/monitoring/alerts/channels/${encodeURIComponent(id)}`, body),
  deleteAlertChannel: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/monitoring/alerts/channels/${encodeURIComponent(id)}`),
  testAlertChannel: (id: string) =>
    apiClient.post<AlertChannelTestResult>(
      `/api/monitoring/alerts/channels/${encodeURIComponent(id)}/test`,
    ),
  createAlertRule: (body: CreateAlertRuleBody) =>
    apiClient.post<AlertRule>('/api/monitoring/alerts/rules', body),
  updateAlertRule: (id: string, body: UpdateAlertRuleBody) =>
    apiClient.patch<AlertRule>(`/api/monitoring/alerts/rules/${encodeURIComponent(id)}`, body),
  deleteAlertRule: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/monitoring/alerts/rules/${encodeURIComponent(id)}`),
};
