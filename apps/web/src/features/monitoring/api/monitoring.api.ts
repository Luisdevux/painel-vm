import type {
  AlertChannelTestResult,
  AlertChannelView,
  AlertMaintenanceWindow,
  AlertRule,
  AlertsOverviewResponse,
  ApplyImageUpdateBody,
  ApplyImageUpdateResult,
  CloudflareAccessApp,
  CloudflareAccessAppsResponse,
  CloudflareAnalyticsRange,
  CloudflareAnalyticsResponse,
  CloudflareApiConfigPublic,
  CloudflareDnsRecord,
  CloudflareFirewallRule,
  CloudflareFirewallRulesResponse,
  CloudflareTunnelRoute,
  CloudflareTunnelStatus,
  CloudflareZoneSettings,
  CreateAlertChannelBody,
  CreateAlertMaintenanceBody,
  CreateAlertRuleBody,
  CreateCloudflareDnsBody,
  CreateCloudflareFirewallRuleBody,
  CreateHealthCheckBody,
  DiskCleanupBody,
  DiskCleanupResult,
  DiskOverview,
  ExportCloudflareBlueprintBody,
  ExportCloudflareBlueprintResponse,
  HealthCheckDiscoverResponse,
  HealthCheckHistoryRange,
  HealthCheckHistoryResponse,
  HealthCheckListResponse,
  HealthCheckTargetView,
  ImageUpdatesOverview,
  ImportCloudflareBlueprintBody,
  ImportCloudflareBlueprintResult,
  MetricsHistoryResponse,
  MetricsRange,
  PreviewCloudflareBlueprintBody,
  PreviewCloudflareBlueprintResponse,
  PublishCloudflareAppBody,
  PublicStatusPageResponse,
  PurgeCloudflareCacheBody,
  ReverseProxyActionResult,
  ReverseProxyEngineName,
  ReverseProxyFileResponse,
  ReverseProxyOverview,
  SaveCloudflareApiConfigBody,
  SaveReverseProxyFileBody,
  StatusPageConfig,
  StatusPageContext,
  StatusPagePublishBody,
  StatusPagePublishResult,
  TopConsumersResponse,
  UnifiedLogQueryBody,
  UnifiedLogQueryResponse,
  UnifiedLogSourcesResponse,
  UpdateAlertChannelBody,
  UpdateAlertRuleBody,
  UpdateCloudflareZoneSettingsBody,
  UpdateHealthCheckBody,
  UpdateStatusPageConfigBody,
  UpsertCloudflareAccessAppBody,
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
  getCloudflareAnalytics: (range: CloudflareAnalyticsRange) =>
    apiClient.get<CloudflareAnalyticsResponse>(
      `/api/monitoring/cloudflare/api/analytics?range=${encodeURIComponent(range)}`,
    ),
  getCloudflareZoneSettings: () =>
    apiClient.get<CloudflareZoneSettings>('/api/monitoring/cloudflare/api/zone-settings'),
  updateCloudflareZoneSettings: (body: UpdateCloudflareZoneSettingsBody) =>
    apiClient.patch<CloudflareZoneSettings>('/api/monitoring/cloudflare/api/zone-settings', body),
  purgeCloudflareCache: (body: PurgeCloudflareCacheBody) =>
    apiClient.post<{ ok: boolean; message: string }>(
      '/api/monitoring/cloudflare/api/cache/purge',
      body,
    ),
  getCloudflareAccessApps: () =>
    apiClient.get<CloudflareAccessAppsResponse>('/api/monitoring/cloudflare/api/access/apps'),
  createCloudflareAccessApp: (body: UpsertCloudflareAccessAppBody) =>
    apiClient.post<CloudflareAccessApp>('/api/monitoring/cloudflare/api/access/apps', body),
  updateCloudflareAccessApp: (appId: string, body: UpsertCloudflareAccessAppBody) =>
    apiClient.put<CloudflareAccessApp>(
      `/api/monitoring/cloudflare/api/access/apps/${encodeURIComponent(appId)}`,
      body,
    ),
  deleteCloudflareAccessApp: (appId: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/monitoring/cloudflare/api/access/apps/${encodeURIComponent(appId)}`,
    ),
  getCloudflareFirewallRules: () =>
    apiClient.get<CloudflareFirewallRulesResponse>(
      '/api/monitoring/cloudflare/api/firewall/rules',
    ),
  createCloudflareFirewallRule: (body: CreateCloudflareFirewallRuleBody) =>
    apiClient.post<CloudflareFirewallRule>(
      '/api/monitoring/cloudflare/api/firewall/rules',
      body,
    ),
  deleteCloudflareFirewallRule: (ruleId: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/monitoring/cloudflare/api/firewall/rules/${encodeURIComponent(ruleId)}`,
    ),
  exportCloudflareBlueprint: (body: ExportCloudflareBlueprintBody) =>
    apiClient.post<ExportCloudflareBlueprintResponse>(
      '/api/monitoring/cloudflare/api/blueprint/export',
      body,
    ),
  previewCloudflareBlueprint: (body: PreviewCloudflareBlueprintBody) =>
    apiClient.post<PreviewCloudflareBlueprintResponse>(
      '/api/monitoring/cloudflare/api/blueprint/preview',
      body,
    ),
  importCloudflareBlueprint: (body: ImportCloudflareBlueprintBody) =>
    apiClient.post<ImportCloudflareBlueprintResult>(
      '/api/monitoring/cloudflare/api/blueprint/import',
      body,
    ),
  getHealthChecks: () => apiClient.get<HealthCheckListResponse>('/api/monitoring/health-checks'),
  discoverHealthChecks: () =>
    apiClient.get<HealthCheckDiscoverResponse>('/api/monitoring/health-checks/discover'),
  getHealthCheckHistory: (id: string, range: HealthCheckHistoryRange) =>
    apiClient.get<HealthCheckHistoryResponse>(
      `/api/monitoring/health-checks/${encodeURIComponent(id)}/history?range=${encodeURIComponent(range)}`,
    ),
  createHealthCheck: (body: CreateHealthCheckBody) =>
    apiClient.post<HealthCheckTargetView>('/api/monitoring/health-checks', body),
  updateHealthCheck: (id: string, body: UpdateHealthCheckBody) =>
    apiClient.patch<HealthCheckTargetView>(
      `/api/monitoring/health-checks/${encodeURIComponent(id)}`,
      body,
    ),
  deleteHealthCheck: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/monitoring/health-checks/${encodeURIComponent(id)}`),
  runHealthChecks: () => apiClient.post<HealthCheckListResponse>('/api/monitoring/health-checks/run'),
  getStatusPageConfig: () => apiClient.get<StatusPageConfig>('/api/monitoring/status-page/config'),
  getStatusPageContext: () =>
    apiClient.get<StatusPageContext>('/api/monitoring/status-page/context'),
  updateStatusPageConfig: (body: UpdateStatusPageConfigBody) =>
    apiClient.put<StatusPageConfig>('/api/monitoring/status-page/config', body),
  publishStatusPageCloudflare: (body: StatusPagePublishBody) =>
    apiClient.post<StatusPagePublishResult>('/api/monitoring/status-page/publish', body),
  unpublishStatusPageCloudflare: () =>
    apiClient.post<{ ok: boolean; message: string; config: StatusPageConfig }>(
      '/api/monitoring/status-page/unpublish',
    ),
  getPublicStatus: () => apiClient.get<PublicStatusPageResponse>('/api/public/status'),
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
  createAlertMaintenance: (body: CreateAlertMaintenanceBody) =>
    apiClient.post<AlertMaintenanceWindow>('/api/monitoring/alerts/maintenance', body),
  deleteAlertMaintenance: (id: string) =>
    apiClient.delete<{ ok: boolean }>(
      `/api/monitoring/alerts/maintenance/${encodeURIComponent(id)}`,
    ),
  getLogSources: () => apiClient.get<UnifiedLogSourcesResponse>('/api/logs/sources'),
  queryLogs: (body: UnifiedLogQueryBody) =>
    apiClient.post<UnifiedLogQueryResponse>('/api/logs/query', body),
  getImageUpdates: (opts?: { force?: boolean; includeSystem?: boolean }) => {
    const qs = new URLSearchParams();
    if (opts?.force) qs.set('force', 'true');
    if (opts?.includeSystem) qs.set('includeSystem', 'true');
    const query = qs.toString();
    return apiClient.get<ImageUpdatesOverview>(
      `/api/monitoring/image-updates${query ? `?${query}` : ''}`,
    );
  },
  applyImageUpdate: (body: ApplyImageUpdateBody) =>
    apiClient.post<ApplyImageUpdateResult>('/api/monitoring/image-updates/apply', body),
  getReverseProxyOverview: () =>
    apiClient.get<ReverseProxyOverview>('/api/host/proxy/overview'),
  getReverseProxyFile: (engine: ReverseProxyEngineName, path: string) =>
    apiClient.get<ReverseProxyFileResponse>(
      `/api/host/proxy/file?engine=${encodeURIComponent(engine)}&path=${encodeURIComponent(path)}`,
    ),
  validateReverseProxy: (engine: ReverseProxyEngineName) =>
    apiClient.post<ReverseProxyActionResult>('/api/host/proxy/validate', { engine }),
  saveReverseProxyFile: (body: SaveReverseProxyFileBody) =>
    apiClient.put<ReverseProxyActionResult>('/api/host/proxy/file', body),
  reloadReverseProxy: (engine: ReverseProxyEngineName) =>
    apiClient.post<ReverseProxyActionResult>('/api/host/proxy/reload', { engine }),
};
