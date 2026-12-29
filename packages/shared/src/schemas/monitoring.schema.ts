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

// --- Cloudflare Blueprint (Export / Preview / Import JSON — v2 Full-Coverage) ---
export const CloudflareBlueprintSectionSchema = z.enum([
  'tunnelRoutes',
  'dnsRecords',
  'zoneSettings',
  'accessApps',
  'firewallRules',
  'rulesets',
  'pageRules',
  'wafRules',
  'extras',
]);

export const CloudflareBlueprintCoverageItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  status: z.enum(['ok', 'permission_missing', 'not_available', 'error']),
  count: z.number().int().nonnegative(),
  requiredPermission: z.string().optional(),
  note: z.string().optional(),
});

export const CloudflareBlueprintRawZoneSettingSchema = z.object({
  id: z.string().min(1).max(120),
  value: z.unknown(),
});

export const CloudflareBlueprintPrivateRouteSchema = z.object({
  network: z.string().trim().min(1).max(80),
  comment: z.string().max(200).default(''),
  virtualNetworkId: z.string().optional(),
});

export const CloudflareBlueprintTunnelRouteSchema = z.object({
  hostname: z.string().trim().min(1).max(255),
  service: z.string().trim().min(1).max(300),
  path: z.string().trim().max(200).optional(),
  originRequest: z.record(z.unknown()).optional(),
});

export const CloudflareBlueprintDnsRecordSchema = z.object({
  type: z.string().trim().min(1).max(16),
  name: z.string().trim().min(1).max(255),
  content: z.string().trim().min(1).max(2048),
  proxied: z.boolean().default(false),
  ttl: z.number().int().min(1).max(86400).default(1),
  isTunnelCname: z.boolean().default(false),
  priority: z.number().int().min(0).max(65535).optional(),
  data: z.record(z.unknown()).optional(),
  comment: z.string().max(500).optional(),
  tags: z.array(z.string()).optional(),
});

export const CloudflareBlueprintZoneSettingsSchema = z.object({
  ssl: CloudflareSslModeSchema.optional(),
  alwaysUseHttps: z.boolean().optional(),
  securityLevel: CloudflareSecurityLevelSchema.optional(),
  http3: z.boolean().optional(),
  brotli: z.boolean().optional(),
  minTlsVersion: z.enum(['1.0', '1.1', '1.2', '1.3']).optional(),
  automaticHttpsRewrites: z.boolean().optional(),
  tls13: z.string().optional(),
  zeroRtt: z.boolean().optional(),
  alwaysOnline: z.boolean().optional(),
  browserCacheTtl: z.number().int().nonnegative().optional(),
});

export const CloudflareBlueprintAccessPolicySchema = z.object({
  name: z.string().max(200).default('Policy'),
  decision: z.string().default('allow'),
  precedence: z.number().int().min(0).default(1),
  reusable: z.boolean().default(false),
  sessionDuration: z.string().optional(),
  include: z.array(z.record(z.unknown())).default([]),
  exclude: z.array(z.record(z.unknown())).default([]),
  require: z.array(z.record(z.unknown())).default([]),
});

export const CloudflareBlueprintAccessAppSchema = z.object({
  name: z.string().trim().min(1).max(100),
  domain: z.string().trim().min(1).max(255),
  type: z.string().default('self_hosted'),
  sessionDuration: z.string().default('24h'),
  isPanelApp: z.boolean().default(false),
  allowedEmails: z.array(z.string()).default([]),
  allowedEmailDomains: z.array(z.string()).default([]),
  selfHostedDomains: z.array(z.string()).optional(),
  options: z.record(z.unknown()).optional(),
  policies: z.array(CloudflareBlueprintAccessPolicySchema).optional(),
});

export const CloudflareBlueprintFirewallRuleSchema = z.object({
  mode: z.string().trim().min(1).max(40),
  target: z.string().trim().min(1).max(32),
  value: z.string().trim().min(1).max(128),
  notes: z.string().max(200).default(''),
});

export const CloudflareBlueprintLockdownSchema = z.object({
  urls: z.array(z.string()).default([]),
  configurations: z.array(z.object({ target: z.string(), value: z.string() })).default([]),
  description: z.string().max(300).default(''),
  paused: z.boolean().default(false),
});

export const CloudflareBlueprintUaRuleSchema = z.object({
  mode: z.string().default('block'),
  value: z.string().default(''),
  description: z.string().max(300).default(''),
  paused: z.boolean().default(false),
});

export const CloudflareBlueprintRulesetSchema = z.object({
  phase: z.string().min(1).max(120),
  name: z.string().max(200).default(''),
  description: z.string().max(400).default(''),
  rules: z.array(z.record(z.unknown())).default([]),
});

export const CloudflareBlueprintPageRuleSchema = z.object({
  targets: z.array(z.record(z.unknown())).default([]),
  actions: z.array(z.record(z.unknown())).default([]),
  priority: z.number().int().min(1).default(1),
  status: z.string().default('active'),
});

export const CloudflareBlueprintWafRuleSchema = z.object({
  description: z.string().max(200).default(''),
  expression: z.string().min(1).max(4096),
  action: z.string().min(1).max(64),
  enabled: z.boolean().default(true),
});

export const CloudflareBlueprintExtrasSchema = z.object({
  dnsSettings: z.record(z.unknown()).nullable().optional(),
  dnssecStatus: z.string().nullable().optional(),
  universalSslEnabled: z.boolean().nullable().optional(),
  botManagement: z.record(z.unknown()).nullable().optional(),
  managedHeaders: z
    .object({
      requestHeaders: z.array(z.object({ id: z.string(), enabled: z.boolean() })).default([]),
      responseHeaders: z.array(z.object({ id: z.string(), enabled: z.boolean() })).default([]),
    })
    .nullable()
    .optional(),
  urlNormalization: z.record(z.unknown()).nullable().optional(),
  customPages: z
    .array(z.object({ id: z.string(), url: z.string().nullable(), state: z.string() }))
    .default([]),
  emailRouting: z
    .object({
      enabled: z.boolean(),
      rules: z.array(z.record(z.unknown())).default([]),
    })
    .nullable()
    .optional(),
  workersRoutes: z
    .array(z.object({ pattern: z.string(), script: z.string().optional() }))
    .default([]),
  reusableAccessPolicies: z.array(CloudflareBlueprintAccessPolicySchema).default([]),
  accessGroups: z
    .array(
      z.object({
        name: z.string(),
        include: z.array(z.record(z.unknown())).default([]),
        exclude: z.array(z.record(z.unknown())).default([]),
        require: z.array(z.record(z.unknown())).default([]),
      }),
    )
    .default([]),
  zeroTrustOrg: z.record(z.unknown()).nullable().optional(),
});

export const CloudflareBlueprintSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2)]),
  exportedAt: z.string(),
  templatized: z.boolean(),
  sourceDomainHint: z.string().nullable(),
  tunnel: z.object({
    routes: z.array(CloudflareBlueprintTunnelRouteSchema),
    catchAllService: z.string().default('http_status:404'),
    warpRoutingEnabled: z.boolean().nullable().default(null),
    globalOriginRequest: z.record(z.unknown()).optional(),
    privateRoutes: z.array(CloudflareBlueprintPrivateRouteSchema).default([]),
  }),
  dnsRecords: z.array(CloudflareBlueprintDnsRecordSchema),
  zoneSettings: CloudflareBlueprintZoneSettingsSchema.nullable(),
  zoneSettingsRaw: z.array(CloudflareBlueprintRawZoneSettingSchema).default([]),
  accessApps: z.array(CloudflareBlueprintAccessAppSchema),
  firewallRules: z.array(CloudflareBlueprintFirewallRuleSchema),
  zoneLockdowns: z.array(CloudflareBlueprintLockdownSchema).default([]),
  uaRules: z.array(CloudflareBlueprintUaRuleSchema).default([]),
  rulesets: z.array(CloudflareBlueprintRulesetSchema).default([]),
  pageRules: z.array(CloudflareBlueprintPageRuleSchema).default([]),
  wafRules: z.array(CloudflareBlueprintWafRuleSchema),
  extras: CloudflareBlueprintExtrasSchema.optional(),
  coverage: z.array(CloudflareBlueprintCoverageItemSchema).default([]),
  warnings: z.array(z.string()).default([]),
});

export const ExportCloudflareBlueprintBodySchema = z.object({
  templatizeDomain: z.boolean().default(true),
  anonymizeEmails: z.boolean().default(true),
});

export const ExportCloudflareBlueprintResponseSchema = z.object({
  fileName: z.string(),
  blueprint: CloudflareBlueprintSchema,
});

export const PreviewCloudflareBlueprintBodySchema = z.object({
  blueprint: CloudflareBlueprintSchema,
  targetDomain: z.string().trim().max(150).optional(),
  ownerEmail: z.string().trim().email().optional(),
});

export const PreviewCloudflareBlueprintResponseSchema = z.object({
  resolvedDomain: z.string(),
  resolvedTunnelTarget: z.string(),
  resolvedOwnerEmail: z.string(),
  counts: z.object({
    tunnelRoutes: z.number().int().nonnegative(),
    dnsRecords: z.number().int().nonnegative(),
    zoneSettingsFields: z.number().int().nonnegative(),
    accessApps: z.number().int().nonnegative(),
    firewallRules: z.number().int().nonnegative(),
    rulesets: z.number().int().nonnegative(),
    pageRules: z.number().int().nonnegative(),
    wafRules: z.number().int().nonnegative(),
    extrasCount: z.number().int().nonnegative(),
  }),
  tunnelRoutes: z.array(CloudflareBlueprintTunnelRouteSchema),
  dnsRecords: z.array(CloudflareBlueprintDnsRecordSchema),
  zoneSettings: CloudflareBlueprintZoneSettingsSchema.nullable(),
  accessApps: z.array(CloudflareBlueprintAccessAppSchema),
  firewallRules: z.array(CloudflareBlueprintFirewallRuleSchema),
  rulesets: z.array(CloudflareBlueprintRulesetSchema),
  pageRules: z.array(CloudflareBlueprintPageRuleSchema),
  wafRules: z.array(CloudflareBlueprintWafRuleSchema),
  coverage: z.array(CloudflareBlueprintCoverageItemSchema),
  warnings: z.array(z.string()),
});

export const ImportCloudflareBlueprintBodySchema = z.object({
  blueprint: CloudflareBlueprintSchema,
  targetDomain: z.string().trim().max(150).optional(),
  ownerEmail: z.string().trim().email().optional(),
  mode: z.enum(['merge', 'replace']).default('merge'),
  sections: z.array(CloudflareBlueprintSectionSchema).min(1),
});

export const ImportCloudflareBlueprintResultSchema = z.object({
  ok: z.boolean(),
  resolvedDomain: z.string(),
  resolvedTunnelTarget: z.string(),
  summary: z.object({
    tunnelRoutesApplied: z.number().int().nonnegative(),
    dnsCreated: z.number().int().nonnegative(),
    dnsSkipped: z.number().int().nonnegative(),
    zoneSettingsUpdated: z.number().int().nonnegative(),
    accessAppsApplied: z.number().int().nonnegative(),
    firewallCreated: z.number().int().nonnegative(),
    firewallSkipped: z.number().int().nonnegative(),
    rulesetsApplied: z.number().int().nonnegative(),
    pageRulesCreated: z.number().int().nonnegative(),
    wafApplied: z.number().int().nonnegative(),
    extrasApplied: z.number().int().nonnegative(),
  }),
  createdAccessAuds: z.array(
    z.object({
      name: z.string(),
      domain: z.string(),
      aud: z.string(),
      isPanelApp: z.boolean(),
    }),
  ),
  warnings: z.array(z.string()),
  errors: z.array(z.string()),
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
export type CloudflareBlueprintSection = z.infer<typeof CloudflareBlueprintSectionSchema>;
export type CloudflareBlueprintCoverageItem = z.infer<typeof CloudflareBlueprintCoverageItemSchema>;
export type CloudflareBlueprintRawZoneSetting = z.infer<typeof CloudflareBlueprintRawZoneSettingSchema>;
export type CloudflareBlueprintPrivateRoute = z.infer<typeof CloudflareBlueprintPrivateRouteSchema>;
export type CloudflareBlueprintTunnelRoute = z.infer<typeof CloudflareBlueprintTunnelRouteSchema>;
export type CloudflareBlueprintDnsRecord = z.infer<typeof CloudflareBlueprintDnsRecordSchema>;
export type CloudflareBlueprintZoneSettings = z.infer<typeof CloudflareBlueprintZoneSettingsSchema>;
export type CloudflareBlueprintAccessPolicy = z.infer<typeof CloudflareBlueprintAccessPolicySchema>;
export type CloudflareBlueprintAccessApp = z.infer<typeof CloudflareBlueprintAccessAppSchema>;
export type CloudflareBlueprintFirewallRule = z.infer<typeof CloudflareBlueprintFirewallRuleSchema>;
export type CloudflareBlueprintLockdown = z.infer<typeof CloudflareBlueprintLockdownSchema>;
export type CloudflareBlueprintUaRule = z.infer<typeof CloudflareBlueprintUaRuleSchema>;
export type CloudflareBlueprintRuleset = z.infer<typeof CloudflareBlueprintRulesetSchema>;
export type CloudflareBlueprintPageRule = z.infer<typeof CloudflareBlueprintPageRuleSchema>;
export type CloudflareBlueprintWafRule = z.infer<typeof CloudflareBlueprintWafRuleSchema>;
export type CloudflareBlueprintExtras = z.infer<typeof CloudflareBlueprintExtrasSchema>;
export type CloudflareBlueprint = z.infer<typeof CloudflareBlueprintSchema>;
export type ExportCloudflareBlueprintBody = z.infer<typeof ExportCloudflareBlueprintBodySchema>;
export type ExportCloudflareBlueprintResponse = z.infer<typeof ExportCloudflareBlueprintResponseSchema>;
export type PreviewCloudflareBlueprintBody = z.infer<typeof PreviewCloudflareBlueprintBodySchema>;
export type PreviewCloudflareBlueprintResponse = z.infer<typeof PreviewCloudflareBlueprintResponseSchema>;
export type ImportCloudflareBlueprintBody = z.infer<typeof ImportCloudflareBlueprintBodySchema>;
export type ImportCloudflareBlueprintResult = z.infer<typeof ImportCloudflareBlueprintResultSchema>;
