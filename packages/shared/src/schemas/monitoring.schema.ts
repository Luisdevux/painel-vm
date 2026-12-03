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
  latest: HealthCheckSampleSchema.nullable(),
  uptime24hPercent: z.number().nullable(),
  avgLatencyMs: z.number().nullable().optional(),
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
export type CloudflareApiConfigPublic = z.infer<typeof CloudflareApiConfigPublicSchema>;
export type SaveCloudflareApiConfigBody = z.infer<typeof SaveCloudflareApiConfigBodySchema>;
export type CloudflareTunnelRoute = z.infer<typeof CloudflareTunnelRouteSchema>;
export type SaveCloudflareTunnelRoutesBody = z.infer<typeof SaveCloudflareTunnelRoutesBodySchema>;
export type CloudflareDnsRecord = z.infer<typeof CloudflareDnsRecordSchema>;
export type CreateCloudflareDnsBody = z.infer<typeof CreateCloudflareDnsBodySchema>;
export type PublishCloudflareAppBody = z.infer<typeof PublishCloudflareAppBodySchema>;
