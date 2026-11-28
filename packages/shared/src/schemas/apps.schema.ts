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
  serverDirExists: z.boolean(),
  backupsDirExists: z.boolean(),
  modsCount: z.number().int().nonnegative(),
  disabledModsCount: z.number().int().nonnegative(),
  backupsCount: z.number().int().nonnegative(),
  candidates: z.array(MinecraftCandidateSchema),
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
  entries: z.array(z.object({ key: z.string().min(1).max(128), value: z.string().max(1024) })),
});

export const MinecraftJsonConfigNameSchema = z.enum(['ops.json', 'whitelist.json', 'banned-players.json']);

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
