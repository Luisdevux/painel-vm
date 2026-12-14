import { z } from 'zod';

export const DiskMountSchema = z.object({
  filesystem: z.string(),
  mount: z.string(),
  totalBytes: z.number().nonnegative(),
  usedBytes: z.number().nonnegative(),
  availableBytes: z.number().nonnegative(),
  usedPercent: z.number(),
});

export const DiskDirectoryUsageSchema = z.object({
  label: z.string(),
  path: z.string(),
  bytes: z.number().nonnegative(),
});

export const ContainerImageItemSchema = z.object({
  repo: z.string(),
  tag: z.string(),
  id: z.string(),
  sizeBytes: z.number().nonnegative(),
  dangling: z.boolean(),
});

export const DiskOverviewSchema = z.object({
  mounts: z.array(DiskMountSchema),
  directories: z.array(DiskDirectoryUsageSchema),
  images: z.array(ContainerImageItemSchema),
  danglingBytes: z.number().nonnegative(),
  aptCacheBytes: z.number().nonnegative(),
  journalUsageBytes: z.number().nonnegative().default(0),
  reclaimableBytes: z.number().nonnegative(),
  collectedAt: z.string().datetime(),
});

export const DiskCleanupTargetSchema = z.enum(['images', 'apt', 'journal', 'all']);

export const DiskCleanupBodySchema = z.object({
  target: DiskCleanupTargetSchema,
});

export const DiskCleanupResultSchema = z.object({
  ok: z.boolean(),
  imagesRemoved: z.number().int().nonnegative(),
  aptCleaned: z.boolean(),
  journalCleaned: z.boolean().default(false),
  messages: z.array(z.string()),
});

export const CloudflareTunnelModeSchema = z.enum(['k3s', 'systemd', 'unavailable']);

export const CloudflareTunnelStatusSchema = z.object({
  mode: CloudflareTunnelModeSchema,
  healthy: z.boolean(),
  podName: z.string().nullable(),
  version: z.string().nullable(),
  latestVersionHint: z.string().nullable(),
  activeConnections: z.number().int().nonnegative(),
  edgeLocations: z.array(z.string()),
  recentLogs: z.array(z.string()),
  error: z.string().nullable(),
  checkedAt: z.string().datetime(),
});

export const HealthCheckSampleSchema = z.object({
  ts: z.string().datetime(),
  ok: z.boolean(),
  statusCode: z.number().int().nullable(),
  latencyMs: z.number().nonnegative(),
  error: z.string().nullable(),
});

export const HealthCheckTargetViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().url(),
  enabled: z.boolean(),
  publicVisible: z.boolean().default(false),
  latest: HealthCheckSampleSchema.nullable(),
  uptime24hPercent: z.number().nullable(),
  avgLatencyMs: z.number().nullable().optional(),
  tlsDaysRemaining: z.number().int().nullable().optional(),
  tlsExpiresAt: z.string().datetime().nullable().optional(),
  tlsIssuer: z.string().nullable().optional(),
  history: z.array(HealthCheckSampleSchema),
});

export const HealthCheckHistoryRangeSchema = z.enum(['24h', '7d', '30d']);

export const HealthCheckHistoryResponseSchema = z.object({
  targetId: z.string(),
  name: z.string(),
  url: z.string().url(),
  range: HealthCheckHistoryRangeSchema,
  source: z.enum(['mongodb', 'memory']),
  slaPercent: z.number().nullable(),
  avgLatencyMs: z.number().nullable(),
  p95LatencyMs: z.number().nullable(),
  totalChecks: z.number().int().nonnegative(),
  failedChecks: z.number().int().nonnegative(),
  points: z.array(HealthCheckSampleSchema),
});

export const HealthCheckListResponseSchema = z.object({
  source: z.enum(['mongodb', 'memory']),
  targets: z.array(HealthCheckTargetViewSchema),
});

export const CreateHealthCheckBodySchema = z.object({
  name: z.string().trim().min(1, 'Nome obrigatório').max(80),
  url: z.string().trim().url('URL inválida'),
  enabled: z.boolean().default(true),
  publicVisible: z.boolean().default(false),
});

export const UpdateHealthCheckBodySchema = z.object({
  name: z.string().trim().min(1, 'Nome obrigatório').max(80).optional(),
  enabled: z.boolean().optional(),
  publicVisible: z.boolean().optional(),
});

export const StatusPageConfigSchema = z.object({
  enabled: z.boolean().default(false),
  publicHost: z.string().trim().max(253).nullable().default(null),
  title: z.string().trim().min(1).max(80).default('Status dos Serviços'),
  subtitle: z
    .string()
    .trim()
    .max(180)
    .default('Monitoramento contínuo de disponibilidade e latência.'),
  customMessage: z.string().trim().max(300).nullable().default(null),
  showIncidentHistory: z.boolean().default(true),
  showServiceHosts: z.boolean().default(false),
});

export const UpdateStatusPageConfigBodySchema = z.object({
  enabled: z.boolean().optional(),
  publicHost: z.string().trim().max(253).nullable().optional(),
  title: z.string().trim().min(1, 'Título obrigatório').max(80).optional(),
  subtitle: z.string().trim().max(180).optional(),
  customMessage: z.string().trim().max(300).nullable().optional(),
  showIncidentHistory: z.boolean().optional(),
  showServiceHosts: z.boolean().optional(),
});

export const StatusPagePublishBodySchema = z.object({
  hostname: z.string().trim().min(4, 'Informe um subdomínio válido').max(253),
  createDnsCname: z.boolean().default(true),
});

export const StatusPagePublishResultSchema = z.object({
  ok: z.boolean(),
  hostname: z.string(),
  publicUrl: z.string().url(),
  tunnelService: z.string(),
  dnsCreated: z.boolean(),
  dnsMessage: z.string(),
  config: StatusPageConfigSchema,
});

export const StatusPageContextSchema = z.object({
  config: StatusPageConfigSchema,
  cloudflareConfigured: z.boolean(),
  suggestedBaseDomain: z.string().nullable(),
  suggestedStatusHost: z.string().nullable(),
  adminHost: z.string().nullable(),
  localListenPort: z.number().int().positive(),
  tunnelServicePreview: z.string(),
});

export const PublicStatusBarSchema = z.object({
  ts: z.string().datetime(),
  ok: z.boolean(),
  latencyMs: z.number().nonnegative(),
});

export const PublicStatusServiceSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayHost: z.string().nullable(),
  status: z.enum(['operational', 'degraded', 'down', 'unknown']),
  latencyMs: z.number().nonnegative().nullable(),
  uptime24hPercent: z.number().nullable(),
  sla7dPercent: z.number().nullable(),
  bars: z.array(PublicStatusBarSchema),
});

export const PublicStatusIncidentSchema = z.object({
  serviceName: z.string(),
  ts: z.string().datetime(),
  statusCode: z.number().int().nullable(),
  summary: z.string(),
});

export const PublicStatusPageResponseSchema = z.object({
  enabled: z.boolean(),
  title: z.string(),
  subtitle: z.string(),
  customMessage: z.string().nullable(),
  activeMaintenance: z
    .object({
      reason: z.string(),
      endsAt: z.string().datetime(),
    })
    .nullable()
    .optional(),
  overallStatus: z.enum(['operational', 'degraded', 'outage', 'unknown']),
  generatedAt: z.string().datetime(),
  services: z.array(PublicStatusServiceSchema),
  incidents: z.array(PublicStatusIncidentSchema),
});

export const HealthCheckDiscoveredCandidateSchema = z.object({
  name: z.string(),
  url: z.string().url(),
  source: z.enum(['public-origin', 'cloudflare-tunnel', 'k8s-ingress']),
  alreadyExists: z.boolean(),
});

export const HealthCheckDiscoverResponseSchema = z.object({
  candidates: z.array(HealthCheckDiscoveredCandidateSchema),
});

// --- Cloudflare API (Tunnel Ingress + DNS CRUD) ---
export const CloudflareApiConfigPublicSchema = z.object({
  configured: z.boolean(),
  accountId: z.string(),
  tunnelId: z.string(),
  zoneId: z.string(),
  zoneName: z.string(),
  tokenPreview: z.string(),
});

export const SaveCloudflareApiConfigBodySchema = z.object({
  apiToken: z.string().max(300).optional(), // opcional ao atualizar mantendo o token atual
  accountId: z.string().trim().min(10).max(80),
  tunnelId: z.string().trim().min(10).max(80),
  zoneId: z.string().trim().min(10).max(80),
  zoneName: z.string().trim().max(150).default(''),
});

export const CloudflareTunnelRouteSchema = z.object({
  hostname: z.string().trim().min(1).max(255),
  service: z.string().trim().min(1).max(300),
  path: z.string().trim().max(200).optional(),
});

export const SaveCloudflareTunnelRoutesBodySchema = z.object({
  routes: z.array(CloudflareTunnelRouteSchema).max(100),
});

export const CloudflareDnsRecordSchema = z.object({
  id: z.string(),
  type: z.string(),
  name: z.string(),
  content: z.string(),
  proxied: z.boolean(),
  ttl: z.number().int(),
  modifiedOn: z.string().nullable(),
});

export const CreateCloudflareDnsBodySchema = z.object({
  type: z.enum(['A', 'AAAA', 'CNAME', 'TXT', 'MX']),
  name: z.string().trim().min(1).max(255),
  content: z.string().trim().min(1).max(500),
  proxied: z.boolean().default(true),
  ttl: z.number().int().min(1).max(86400).default(1),
});

export const PublishCloudflareAppBodySchema = z.object({
  hostname: z.string().trim().min(3).max(255),
  service: z.string().trim().min(3).max(300),
  path: z.string().trim().max(200).optional(),
  createDnsCname: z.boolean().default(true),
});

// --- Cloudflare Analytics (GraphQL) ---
export const CloudflareAnalyticsRangeSchema = z.enum(['24h', '7d']);

export const CloudflareAnalyticsPointSchema = z.object({
  ts: z.string(),
  label: z.string(),
  requests: z.number().nonnegative(),
  cachedRequests: z.number().nonnegative(),
  bytes: z.number().nonnegative(),
  cachedBytes: z.number().nonnegative(),
  threats: z.number().nonnegative(),
  pageViews: z.number().nonnegative(),
  uniques: z.number().nonnegative(),
});

export const CloudflareAnalyticsStatusBucketSchema = z.object({
  group: z.enum(['2xx', '3xx', '4xx', '5xx', 'other']),
  requests: z.number().nonnegative(),
});

export const CloudflareAnalyticsCountrySchema = z.object({
  country: z.string(),
  requests: z.number().nonnegative(),
  threats: z.number().nonnegative(),
  bytes: z.number().nonnegative(),
});

export const CloudflareAnalyticsResponseSchema = z.object({
  configured: z.boolean(),
  range: CloudflareAnalyticsRangeSchema,
  permissionError: z.string().nullable().default(null),
  totals: z.object({
    requests: z.number().nonnegative(),
    cachedRequests: z.number().nonnegative(),
    cacheHitPercent: z.number().min(0).max(100),
    bytes: z.number().nonnegative(),
    cachedBytes: z.number().nonnegative(),
    threats: z.number().nonnegative(),
    pageViews: z.number().nonnegative(),
    uniques: z.number().nonnegative(),
  }),
  series: z.array(CloudflareAnalyticsPointSchema),
  statusBreakdown: z.array(CloudflareAnalyticsStatusBucketSchema),
  topCountries: z.array(CloudflareAnalyticsCountrySchema),
});

// --- Cloudflare Zone Settings & Cache Purge ---
export const CloudflareSslModeSchema = z.enum(['off', 'flexible', 'full', 'strict']);
export const CloudflareSecurityLevelSchema = z.enum([
  'off',
  'essentially_off',
  'low',
  'medium',
  'high',
  'under_attack',
]);

export const CloudflareZoneSettingsSchema = z.object({
  configured: z.boolean(),
  permissionError: z.string().nullable().default(null),
  ssl: CloudflareSslModeSchema.default('full'),
  alwaysUseHttps: z.boolean().default(true),
  securityLevel: CloudflareSecurityLevelSchema.default('medium'),
  developmentMode: z.boolean().default(false),
  developmentModeRemainingSeconds: z.number().int().nonnegative().default(0),
  http3: z.boolean().default(true),
  brotli: z.boolean().default(true),
  minTlsVersion: z.string().default('1.2'),
});

export const UpdateCloudflareZoneSettingsBodySchema = z.object({
  ssl: CloudflareSslModeSchema.optional(),
  alwaysUseHttps: z.boolean().optional(),
  securityLevel: CloudflareSecurityLevelSchema.optional(),
  developmentMode: z.boolean().optional(),
  http3: z.boolean().optional(),
  brotli: z.boolean().optional(),
  minTlsVersion: z.enum(['1.0', '1.1', '1.2', '1.3']).optional(),
});

export const PurgeCloudflareCacheBodySchema = z.object({
  purgeEverything: z.boolean().default(false),
  files: z.array(z.string().trim().url()).max(30).optional(),
});

// --- Cloudflare Zero Trust Access Apps ---
export const CloudflareAccessAppSchema = z.object({
  id: z.string(),
  name: z.string(),
  domain: z.string(),
  type: z.string(),
  sessionDuration: z.string(),
  allowedEmails: z.array(z.string()),
  allowedEmailDomains: z.array(z.string()),
  policyCount: z.number().int().nonnegative(),
  createdAt: z.string().nullable(),
  scope: z.enum(['account', 'zone']).optional(),
  isCurrentPanel: z.boolean().optional(),
  hasReusablePolicy: z.boolean().optional(),
});

export const CloudflareAccessAppsResponseSchema = z.object({
  configured: z.boolean(),
  permissionError: z.string().nullable().default(null),
  apps: z.array(CloudflareAccessAppSchema),
});

export const UpsertCloudflareAccessAppBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  domain: z.string().trim().min(3).max(255),
  sessionDuration: z.enum(['1h', '6h', '12h', '24h', '72h', '168h', '720h']).default('24h'),
  allowedEmails: z.array(z.string().trim().email()).max(100).default([]),
  allowedEmailDomains: z.array(z.string().trim().min(3).max(120)).max(20).default([]),
});

// --- Cloudflare Firewall / IP Access Rules ---
export const CloudflareFirewallRuleModeSchema = z.enum([
  'block',
  'challenge',
  'managed_challenge',
  'js_challenge',
  'whitelist',
]);

export const CloudflareFirewallRuleTargetSchema = z.enum(['ip', 'ip_range', 'country']);

export const CloudflareFirewallRuleSchema = z.object({
  id: z.string(),
  mode: z.string(),
  target: z.string(),
  value: z.string(),
  notes: z.string(),
  createdOn: z.string().nullable(),
});

export const CloudflareFirewallRulesResponseSchema = z.object({
  configured: z.boolean(),
  permissionError: z.string().nullable().default(null),
  rules: z.array(CloudflareFirewallRuleSchema),
});

export const CreateCloudflareFirewallRuleBodySchema = z.object({
  mode: CloudflareFirewallRuleModeSchema,
  target: CloudflareFirewallRuleTargetSchema.default('ip'),
  value: z.string().trim().min(2).max(64),
  notes: z.string().trim().max(200).default(''),
});

export type DiskMount = z.infer<typeof DiskMountSchema>;
export type DiskDirectoryUsage = z.infer<typeof DiskDirectoryUsageSchema>;
export type ContainerImageItem = z.infer<typeof ContainerImageItemSchema>;
export type DiskOverview = z.infer<typeof DiskOverviewSchema>;
export type DiskCleanupTarget = z.infer<typeof DiskCleanupTargetSchema>;
export type DiskCleanupBody = z.infer<typeof DiskCleanupBodySchema>;
export type DiskCleanupResult = z.infer<typeof DiskCleanupResultSchema>;
export type CloudflareTunnelStatus = z.infer<typeof CloudflareTunnelStatusSchema>;
export type HealthCheckSample = z.infer<typeof HealthCheckSampleSchema>;
export type HealthCheckTargetView = z.infer<typeof HealthCheckTargetViewSchema>;
export type HealthCheckHistoryRange = z.infer<typeof HealthCheckHistoryRangeSchema>;
export type HealthCheckHistoryResponse = z.infer<typeof HealthCheckHistoryResponseSchema>;
export type HealthCheckListResponse = z.infer<typeof HealthCheckListResponseSchema>;
export type CreateHealthCheckBody = z.infer<typeof CreateHealthCheckBodySchema>;
export type UpdateHealthCheckBody = z.infer<typeof UpdateHealthCheckBodySchema>;
export type StatusPageConfig = z.infer<typeof StatusPageConfigSchema>;
export type UpdateStatusPageConfigBody = z.infer<typeof UpdateStatusPageConfigBodySchema>;
export type StatusPagePublishBody = z.infer<typeof StatusPagePublishBodySchema>;
export type StatusPagePublishResult = z.infer<typeof StatusPagePublishResultSchema>;
export type StatusPageContext = z.infer<typeof StatusPageContextSchema>;
export type PublicStatusBar = z.infer<typeof PublicStatusBarSchema>;
export type PublicStatusService = z.infer<typeof PublicStatusServiceSchema>;
export type PublicStatusIncident = z.infer<typeof PublicStatusIncidentSchema>;
export type PublicStatusPageResponse = z.infer<typeof PublicStatusPageResponseSchema>;
export type HealthCheckDiscoveredCandidate = z.infer<typeof HealthCheckDiscoveredCandidateSchema>;
export type HealthCheckDiscoverResponse = z.infer<typeof HealthCheckDiscoverResponseSchema>;
export type CloudflareApiConfigPublic = z.infer<typeof CloudflareApiConfigPublicSchema>;
export type SaveCloudflareApiConfigBody = z.infer<typeof SaveCloudflareApiConfigBodySchema>;
export type CloudflareTunnelRoute = z.infer<typeof CloudflareTunnelRouteSchema>;
export type SaveCloudflareTunnelRoutesBody = z.infer<typeof SaveCloudflareTunnelRoutesBodySchema>;
export type CloudflareDnsRecord = z.infer<typeof CloudflareDnsRecordSchema>;
export type CreateCloudflareDnsBody = z.infer<typeof CreateCloudflareDnsBodySchema>;
export type PublishCloudflareAppBody = z.infer<typeof PublishCloudflareAppBodySchema>;
export type CloudflareAnalyticsRange = z.infer<typeof CloudflareAnalyticsRangeSchema>;
export type CloudflareAnalyticsPoint = z.infer<typeof CloudflareAnalyticsPointSchema>;
export type CloudflareAnalyticsStatusBucket = z.infer<typeof CloudflareAnalyticsStatusBucketSchema>;
export type CloudflareAnalyticsCountry = z.infer<typeof CloudflareAnalyticsCountrySchema>;
export type CloudflareAnalyticsResponse = z.infer<typeof CloudflareAnalyticsResponseSchema>;
export type CloudflareSslMode = z.infer<typeof CloudflareSslModeSchema>;
export type CloudflareSecurityLevel = z.infer<typeof CloudflareSecurityLevelSchema>;
export type CloudflareZoneSettings = z.infer<typeof CloudflareZoneSettingsSchema>;
export type UpdateCloudflareZoneSettingsBody = z.infer<typeof UpdateCloudflareZoneSettingsBodySchema>;
export type PurgeCloudflareCacheBody = z.infer<typeof PurgeCloudflareCacheBodySchema>;
export type CloudflareAccessApp = z.infer<typeof CloudflareAccessAppSchema>;
export type CloudflareAccessAppsResponse = z.infer<typeof CloudflareAccessAppsResponseSchema>;
export type UpsertCloudflareAccessAppBody = z.infer<typeof UpsertCloudflareAccessAppBodySchema>;
export type CloudflareFirewallRuleMode = z.infer<typeof CloudflareFirewallRuleModeSchema>;
export type CloudflareFirewallRuleTarget = z.infer<typeof CloudflareFirewallRuleTargetSchema>;
export type CloudflareFirewallRule = z.infer<typeof CloudflareFirewallRuleSchema>;
export type CloudflareFirewallRulesResponse = z.infer<typeof CloudflareFirewallRulesResponseSchema>;
export type CreateCloudflareFirewallRuleBody = z.infer<typeof CreateCloudflareFirewallRuleBodySchema>;
