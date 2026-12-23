import type {
  ConfigBundleSummary,
  ExportConfigBundleBody,
  ExportConfigBundleResponse,
  HostMetricSnapshot,
  ImportConfigApplyBody,
  ImportConfigApplyResult,
  ImportConfigPreviewBody,
  OverviewLayout,
  PanelDatabaseImportBody,
  PanelDatabaseMigrateBody,
  PanelDatabaseMigrateResult,
  PanelDatabaseStatus,
  PanelDatabaseTestResult,
  PanelPreferences,
  SystemStatus,
  UpdatePanelPreferencesBody,
  UserAppearanceResponse,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const overviewApi = {
  getSystemStatus: () => apiClient.get<SystemStatus>('/api/system/status'),
  getLatestMetrics: () => apiClient.get<HostMetricSnapshot>('/api/metrics/latest'),
  getPreferences: () => apiClient.get<PanelPreferences>('/api/system/preferences'),
  updatePreferences: (body: UpdatePanelPreferencesBody) =>
    apiClient.put<PanelPreferences>('/api/system/preferences', body),
  getPanelDatabaseStatus: () => apiClient.get<PanelDatabaseStatus>('/api/system/database'),
  testPanelDatabaseUri: (uri: string) =>
    apiClient.post<PanelDatabaseTestResult>('/api/system/database/test', { uri }),
  switchPanelDatabaseUri: (uri: string) =>
    apiClient.post<PanelDatabaseStatus>('/api/system/database/switch', { uri }),
  resetPanelDatabaseEnv: () => apiClient.post<PanelDatabaseStatus>('/api/system/database/reset-env'),
  migratePanelDatabase: (body: PanelDatabaseMigrateBody) =>
    apiClient.post<PanelDatabaseMigrateResult>('/api/system/database/migrate', body),
  exportPanelDatabaseUrl: (includeMetrics = false) =>
    `/api/system/database/export?includeMetrics=${includeMetrics ? 'true' : 'false'}`,
  importPanelDatabase: (body: PanelDatabaseImportBody) =>
    apiClient.post<{ ok: boolean; totalImported: number; collections: Array<{ name: string; imported: number }> }>(
      '/api/system/database/import',
      body,
    ),
  exportConfigBundle: (body: ExportConfigBundleBody) =>
    apiClient.post<ExportConfigBundleResponse>('/api/system/config/export', body),
  previewConfigImport: (body: ImportConfigPreviewBody) =>
    apiClient.post<ConfigBundleSummary>('/api/system/config/import/preview', body),
  applyConfigImport: (body: ImportConfigApplyBody) =>
    apiClient.post<ImportConfigApplyResult>('/api/system/config/import/apply', body),
  getLayout: () => apiClient.get<OverviewLayout>('/api/system/overview-layout'),
  saveLayout: (layout: OverviewLayout) =>
    apiClient.put<OverviewLayout>('/api/system/overview-layout', layout),
  getAppearance: () => apiClient.get<UserAppearanceResponse>('/api/system/appearance'),
  saveAppearance: (body: UserAppearanceResponse) =>
    apiClient.put<UserAppearanceResponse>('/api/system/appearance', body),
};
