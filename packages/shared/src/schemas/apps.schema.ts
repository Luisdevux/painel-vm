import { z } from 'zod';
import {
  K8sIngressSchema,
  K8sPodSchema,
  K8sServiceSchema,
  K8sWorkloadSchema,
} from './k8s.schema.js';

export const MinecraftConfigSchema = z.object({
  namespace: z.string().trim().min(1).max(63),
  workloadKind: z.enum(['deployment', 'statefulset']),
  workloadName: z.string().trim().min(1).max(63),
  containerName: z.string().trim().min(1).max(63),
  serverDir: z.string().trim().min(1).max(512),
  backupsDir: z.string().trim().min(1).max(512),
});

export const MinecraftCandidateSchema = z.object({
  namespace: z.string(),
  workloadKind: z.enum(['deployment', 'statefulset']),
  workloadName: z.string(),
  containerName: z.string(),
  image: z.string(),
  hostDataPath: z.string().nullable(),
});

export const MinecraftStatusSchema = z.object({
  configured: z.boolean(),
  discoveredAutomatically: z.boolean(),
  config: MinecraftConfigSchema.nullable(),
  desiredReplicas: z.number().int().nonnegative(),
  readyReplicas: z.number().int().nonnegative(),
  podName: z.string().nullable(),
  podPhase: z.string().nullable(),
  podIp: z.string().nullable(),
  serverPort: z.number().int().positive(),
  hasIcon: z.boolean(),
  detectedLoader: z.string().nullable(),
  detectedMcVersion: z.string().nullable(),
  serverDirExists: z.boolean(),
  backupsDirExists: z.boolean(),
  modsCount: z.number().int().nonnegative(),
  disabledModsCount: z.number().int().nonnegative(),
  backupsCount: z.number().int().nonnegative(),
  candidates: z.array(MinecraftCandidateSchema),
});

export const MinecraftLivePingSchema = z.object({
  online: z.boolean(),
  host: z.string().nullable(),
  port: z.number().int(),
  latencyMs: z.number().nonnegative().nullable(),
  versionName: z.string().nullable(),
  protocol: z.number().int().nullable(),
  motdRaw: z.string(),
  motdPlain: z.string(),
  playersOnline: z.number().int().nonnegative(),
  playersMax: z.number().int().nonnegative(),
  playersSample: z.array(z.object({ name: z.string(), id: z.string() })),
  hasFavicon: z.boolean(),
  source: z.enum(['slp', 'rcon', 'offline']),
  error: z.string().nullable(),
});

export const MinecraftIconUploadBodySchema = z.object({
  dataBase64: z.string().trim().min(20).max(160_000),
});

export const MinecraftIconResultSchema = z.object({
  ok: z.boolean(),
  exists: z.boolean(),
  sizeBytes: z.number().int().nonnegative(),
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
  updatedAt: z.string().datetime().nullable(),
});

export const MinecraftGracefulPowerBodySchema = z.object({
  action: z.enum(['restart', 'stop']),
  countdownSeconds: z.number().int().min(0).max(120).default(15),
  reason: z.string().trim().max(120).optional(),
});

export const MinecraftGracefulPowerResultSchema = z.object({
  ok: z.boolean(),
  action: z.enum(['restart', 'stop']),
  countdownSeconds: z.number().int().nonnegative(),
  scheduled: z.boolean(),
  message: z.string(),
});

export const MinecraftWhitelistEntrySchema = z.object({
  uuid: z.string(),
  name: z.string(),
});

export const MinecraftOpEntrySchema = z.object({
  uuid: z.string(),
  name: z.string(),
  level: z.number().int().min(1).max(4),
  bypassesPlayerLimit: z.boolean(),
});

export const MinecraftBannedPlayerEntrySchema = z.object({
  uuid: z.string(),
  name: z.string(),
  created: z.string().optional(),
  source: z.string().optional(),
  expires: z.string().optional(),
  reason: z.string().optional(),
});

export const MinecraftBannedIpEntrySchema = z.object({
  ip: z.string(),
  created: z.string().optional(),
  source: z.string().optional(),
  expires: z.string().optional(),
  reason: z.string().optional(),
});

export const MinecraftOnlinePlayerSchema = z.object({
  name: z.string(),
  uuid: z.string().nullable(),
  isOp: z.boolean(),
  opLevel: z.number().int().nullable(),
  isWhitelisted: z.boolean(),
});

export const MinecraftPlayersOverviewSchema = z.object({
  online: z.boolean(),
  playersOnline: z.number().int().nonnegative(),
  playersMax: z.number().int().nonnegative(),
  onlinePlayers: z.array(MinecraftOnlinePlayerSchema),
  whitelistEnabled: z.boolean(),
  whitelist: z.array(MinecraftWhitelistEntrySchema),
  ops: z.array(MinecraftOpEntrySchema),
  bannedPlayers: z.array(MinecraftBannedPlayerEntrySchema),
  bannedIps: z.array(MinecraftBannedIpEntrySchema),
  recentPlayers: z.array(
    z.object({
      name: z.string(),
      uuid: z.string(),
      expiresOn: z.string().optional(),
    }),
  ),
});

export const MinecraftPlayerActionBodySchema = z.object({
  action: z.enum([
    'kick',
    'ban',
    'pardon',
    'ban-ip',
    'pardon-ip',
    'op',
    'deop',
    'whitelist-add',
    'whitelist-remove',
    'gamemode',
    'whisper',
    'tp',
  ]),
  target: z.string().trim().min(1).max(64),
  reason: z.string().trim().max(200).optional(),
  gamemode: z.enum(['survival', 'creative', 'adventure', 'spectator']).optional(),
  message: z.string().trim().min(1).max(200).optional(),
  destination: z.string().trim().min(1).max(64).optional(),
  opLevel: z.number().int().min(1).max(4).optional(),
});

export const MinecraftPlayerActionResultSchema = z.object({
  ok: z.boolean(),
  action: z.string(),
  target: z.string(),
  output: z.string(),
  appliedVia: z.enum(['rcon', 'file', 'both']),
});

export const MinecraftModrinthHitSchema = z.object({
  projectId: z.string(),
  slug: z.string(),
  title: z.string(),
  description: z.string(),
  author: z.string(),
  downloads: z.number().nonnegative(),
  iconUrl: z.string().nullable(),
  categories: z.array(z.string()),
  versions: z.array(z.string()),
  serverSide: z.string(),
  clientSide: z.string(),
  dateModified: z.string(),
});

export const MinecraftModrinthSearchResponseSchema = z.object({
  query: z.string(),
  gameVersion: z.string().nullable(),
  loader: z.string().nullable(),
  totalHits: z.number().int().nonnegative(),
  hits: z.array(MinecraftModrinthHitSchema),
});

export const MinecraftModrinthInstallBodySchema = z.object({
  projectId: z.string().trim().min(1).max(64),
  gameVersion: z.string().trim().max(32).optional(),
  loader: z.string().trim().max(32).optional(),
});

export const MinecraftModrinthInstallResultSchema = z.object({
  ok: z.boolean(),
  projectTitle: z.string(),
  versionNumber: z.string(),
  fileName: z.string(),
  sizeBytes: z.number().nonnegative(),
  sha512Verified: z.boolean(),
});

export const MinecraftCrashReportItemSchema = z.object({
  fileName: z.string(),
  sizeBytes: z.number().nonnegative(),
  createdAt: z.string().datetime(),
  summary: z.string(),
  suspectedMods: z.array(z.string()),
});

export const MinecraftCrashReportDetailSchema = z.object({
  fileName: z.string(),
  sizeBytes: z.number().nonnegative(),
  createdAt: z.string().datetime(),
  summary: z.string(),
  suspectedMods: z.array(z.string()),
  content: z.string(),
  truncated: z.boolean(),
});

export const MinecraftDatapackItemSchema = z.object({
  fileName: z.string(),
  enabled: z.boolean(),
  sizeBytes: z.number().nonnegative(),
  isDirectory: z.boolean(),
});

export const MinecraftWorldInfoSchema = z.object({
  name: z.string(),
  isActiveLevel: z.boolean(),
  sizeBytes: z.number().nonnegative(),
  modifiedAt: z.string().datetime(),
  hasLevelDat: z.boolean(),
  dimensions: z.array(z.string()),
  datapacks: z.array(MinecraftDatapackItemSchema),
});

export const MinecraftToggleDatapackBodySchema = z.object({
  worldName: z.string().trim().min(1).max(64),
  fileName: z.string().trim().min(1).max(255),
  enable: z.boolean(),
});

export const MinecraftJvmConfigSchema = z.object({
  fileName: z.string(),
  exists: z.boolean(),
  xmsMb: z.number().int().nullable(),
  xmxMb: z.number().int().nullable(),
  preset: z.enum(['aikar', 'zgc', 'custom']),
  rawArgs: z.string(),
  hostRamMb: z.number().int().positive(),
  k8sMemoryEnv: z.string().nullable(),
});

export const MinecraftJvmUpdateBodySchema = z.object({
  rawArgs: z.string().max(16 * 1024),
});

export const MinecraftRconBodySchema = z.object({
  command: z.string().trim().min(1).max(300),
});

export const MinecraftRconResultSchema = z.object({
  command: z.string(),
  output: z.string(),
});

export const MinecraftModSchema = z.object({
  fileName: z.string(),
  enabled: z.boolean(),
  sizeBytes: z.number().nonnegative(),
  modifiedAt: z.string().datetime(),
});

export const MinecraftToggleModBodySchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  enable: z.boolean(),
});

export const MinecraftPropertiesResponseSchema = z.object({
  exists: z.boolean(),
  raw: z.string(),
  entries: z.array(z.object({ key: z.string(), value: z.string() })),
});

export const MinecraftPropertiesUpdateBodySchema = z.object({
  entries: z.array(z.object({ key: z.string().min(1).max(128), value: z.string().max(1024) })).min(1),
  merge: z.boolean().optional(),
});

export const MinecraftJsonConfigNameSchema = z.enum([
  'ops.json',
  'whitelist.json',
  'banned-players.json',
  'banned-ips.json',
]);

export const MinecraftJsonConfigResponseSchema = z.object({
  fileName: MinecraftJsonConfigNameSchema,
  exists: z.boolean(),
  raw: z.string(),
});

export const MinecraftJsonConfigUpdateBodySchema = z.object({
  raw: z.string().max(512 * 1024),
});

export const MinecraftBackupSchema = z.object({
  fileName: z.string(),
  sizeBytes: z.number().nonnegative(),
  createdAt: z.string().datetime(),
  isSafetyBackup: z.boolean(),
});

export const MinecraftBackupActionResultSchema = z.object({
  ok: z.boolean(),
  fileName: z.string(),
  safetyBackupFile: z.string().nullable(),
  message: z.string(),
});

// --- DYNAMIC PROJECTS & CI/CD HUB ---
export const ProjectNamespaceSummarySchema = z.object({
  namespace: z.string(),
  status: z.string(),
  createdAt: z.string().nullable(),
  healthy: z.boolean(),
  hasGitLabRunner: z.boolean(),
  workloads: z.array(K8sWorkloadSchema),
  pods: z.array(K8sPodSchema),
  ingresses: z.array(K8sIngressSchema),
  services: z.array(K8sServiceSchema),
});

export const ProjectsOverviewSchema = z.object({
  connected: z.boolean(),
  error: z.string().nullable(),
  projects: z.array(ProjectNamespaceSummarySchema),
  totals: z.object({
    projects: z.number().int().nonnegative(),
    workloads: z.number().int().nonnegative(),
    runningPods: z.number().int().nonnegative(),
    totalPods: z.number().int().nonnegative(),
    ingresses: z.number().int().nonnegative(),
    runners: z.number().int().nonnegative(),
  }),
});

export type MinecraftConfig = z.infer<typeof MinecraftConfigSchema>;
export type MinecraftCandidate = z.infer<typeof MinecraftCandidateSchema>;
export type MinecraftStatus = z.infer<typeof MinecraftStatusSchema>;
export type MinecraftLivePing = z.infer<typeof MinecraftLivePingSchema>;
export type MinecraftIconUploadBody = z.infer<typeof MinecraftIconUploadBodySchema>;
export type MinecraftIconResult = z.infer<typeof MinecraftIconResultSchema>;
export type MinecraftGracefulPowerBody = z.infer<typeof MinecraftGracefulPowerBodySchema>;
export type MinecraftGracefulPowerResult = z.infer<typeof MinecraftGracefulPowerResultSchema>;
export type MinecraftWhitelistEntry = z.infer<typeof MinecraftWhitelistEntrySchema>;
export type MinecraftOpEntry = z.infer<typeof MinecraftOpEntrySchema>;
export type MinecraftBannedPlayerEntry = z.infer<typeof MinecraftBannedPlayerEntrySchema>;
export type MinecraftBannedIpEntry = z.infer<typeof MinecraftBannedIpEntrySchema>;
export type MinecraftOnlinePlayer = z.infer<typeof MinecraftOnlinePlayerSchema>;
export type MinecraftPlayersOverview = z.infer<typeof MinecraftPlayersOverviewSchema>;
export type MinecraftPlayerActionBody = z.infer<typeof MinecraftPlayerActionBodySchema>;
export type MinecraftPlayerActionResult = z.infer<typeof MinecraftPlayerActionResultSchema>;
export type MinecraftModrinthHit = z.infer<typeof MinecraftModrinthHitSchema>;
export type MinecraftModrinthSearchResponse = z.infer<typeof MinecraftModrinthSearchResponseSchema>;
export type MinecraftModrinthInstallBody = z.infer<typeof MinecraftModrinthInstallBodySchema>;
export type MinecraftModrinthInstallResult = z.infer<typeof MinecraftModrinthInstallResultSchema>;
export type MinecraftCrashReportItem = z.infer<typeof MinecraftCrashReportItemSchema>;
export type MinecraftCrashReportDetail = z.infer<typeof MinecraftCrashReportDetailSchema>;
export type MinecraftDatapackItem = z.infer<typeof MinecraftDatapackItemSchema>;
export type MinecraftWorldInfo = z.infer<typeof MinecraftWorldInfoSchema>;
export type MinecraftToggleDatapackBody = z.infer<typeof MinecraftToggleDatapackBodySchema>;
export type MinecraftJvmConfig = z.infer<typeof MinecraftJvmConfigSchema>;
export type MinecraftJvmUpdateBody = z.infer<typeof MinecraftJvmUpdateBodySchema>;
export type MinecraftRconBody = z.infer<typeof MinecraftRconBodySchema>;
export type MinecraftRconResult = z.infer<typeof MinecraftRconResultSchema>;
export type MinecraftMod = z.infer<typeof MinecraftModSchema>;
export type MinecraftToggleModBody = z.infer<typeof MinecraftToggleModBodySchema>;
export type MinecraftPropertiesResponse = z.infer<typeof MinecraftPropertiesResponseSchema>;
export type MinecraftPropertiesUpdateBody = z.infer<typeof MinecraftPropertiesUpdateBodySchema>;
export type MinecraftJsonConfigName = z.infer<typeof MinecraftJsonConfigNameSchema>;
export type MinecraftJsonConfigResponse = z.infer<typeof MinecraftJsonConfigResponseSchema>;
export type MinecraftJsonConfigUpdateBody = z.infer<typeof MinecraftJsonConfigUpdateBodySchema>;
export type MinecraftBackup = z.infer<typeof MinecraftBackupSchema>;
export type MinecraftBackupActionResult = z.infer<typeof MinecraftBackupActionResultSchema>;
export type ProjectNamespaceSummary = z.infer<typeof ProjectNamespaceSummarySchema>;
export type ProjectsOverview = z.infer<typeof ProjectsOverviewSchema>;
