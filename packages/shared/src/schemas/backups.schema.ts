import { z } from 'zod';

export const BackupS3ProviderSchema = z.enum(['r2', 's3', 'b2', 'minio', 'custom']);
export const BackupSourceTypeSchema = z.enum(['directory', 'k3s-sqlite', 'minecraft-world']);
export const BackupScheduleSchema = z.enum(['manual', 'every6h', 'daily', 'weekly']);

export const BackupS3ConfigInputSchema = z.object({
  enabled: z.boolean().default(true),
  provider: BackupS3ProviderSchema.default('r2'),
  endpoint: z.string().trim().url().max(300),
  region: z.string().trim().min(1).max(64).default('auto'),
  bucket: z
    .string()
    .trim()
    .min(2)
    .max(128)
    .regex(/^[a-z0-9][a-z0-9.-]{1,126}[a-z0-9]$/, 'Nome de bucket S3 inválido'),
  prefix: z.string().trim().max(120).default('vmcontrol-backups'),
  accessKeyId: z.string().trim().max(200).optional(), // opcional ao atualizar mantendo o Access Key atual
  secretAccessKey: z.string().max(400).optional(), // opcional ao atualizar mantendo o segredo atual
  forcePathStyle: z.boolean().default(true),
  encryptionPassphrase: z.string().max(256).optional(),
});

export const BackupS3ConfigPublicSchema = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  provider: BackupS3ProviderSchema,
  endpoint: z.string(),
  region: z.string(),
  bucket: z.string(),
  prefix: z.string(),
  accessKeyIdPreview: z.string(),
  hasSecretKey: z.boolean(),
  forcePathStyle: z.boolean(),
  hasEncryptionPassphrase: z.boolean(),
});

export const BackupPolicySchema = z.object({
  id: z.string(),
  name: z.string().min(2).max(80),
  sourceType: BackupSourceTypeSchema,
  sourcePath: z.string().max(300).default(''),
  schedule: BackupScheduleSchema,
  hourUtc: z.number().int().min(0).max(23).default(3),
  retentionCount: z.number().int().min(1).max(90).default(7),
  encrypt: z.boolean().default(false),
  enabled: z.boolean().default(true),
  lastRunAt: z.string().nullable(),
  lastStatus: z.enum(['never', 'running', 'success', 'error']),
  lastError: z.string().nullable(),
});

export const UpsertBackupPolicyBodySchema = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(2).max(80),
  sourceType: BackupSourceTypeSchema,
  sourcePath: z.string().trim().max(300).default(''),
  schedule: BackupScheduleSchema.default('daily'),
  hourUtc: z.number().int().min(0).max(23).default(3),
  retentionCount: z.number().int().min(1).max(90).default(7),
  encrypt: z.boolean().default(false),
  enabled: z.boolean().default(true),
});

export const BackupRunSchema = z.object({
  id: z.string(),
  policyId: z.string(),
  policyName: z.string(),
  sourceType: z.string(),
  status: z.enum(['running', 'success', 'error']),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  sizeBytes: z.number().nonnegative(),
  objectKey: z.string().nullable(),
  encrypted: z.boolean(),
  message: z.string().nullable(),
});

export const RemoteBackupObjectSchema = z.object({
  key: z.string(),
  sizeBytes: z.number().nonnegative(),
  lastModified: z.string().nullable(),
  encrypted: z.boolean(),
});

export const RestoreBackupBodySchema = z.object({
  objectKey: z.string().trim().min(1).max(500),
  targetRelativeDir: z.string().trim().min(1).max(200),
});

export const BackupsOverviewSchema = z.object({
  s3: BackupS3ConfigPublicSchema,
  policies: z.array(BackupPolicySchema),
  runs: z.array(BackupRunSchema),
  storageSource: z.enum(['mongodb', 'memory']),
});

export type BackupS3Provider = z.infer<typeof BackupS3ProviderSchema>;
export type BackupSourceType = z.infer<typeof BackupSourceTypeSchema>;
export type BackupSchedule = z.infer<typeof BackupScheduleSchema>;
export type BackupS3ConfigInput = z.infer<typeof BackupS3ConfigInputSchema>;
export type BackupS3ConfigPublic = z.infer<typeof BackupS3ConfigPublicSchema>;
export type BackupPolicy = z.infer<typeof BackupPolicySchema>;
export type UpsertBackupPolicyBody = z.infer<typeof UpsertBackupPolicyBodySchema>;
export type BackupRun = z.infer<typeof BackupRunSchema>;
export type RemoteBackupObject = z.infer<typeof RemoteBackupObjectSchema>;
export type RestoreBackupBody = z.infer<typeof RestoreBackupBodySchema>;
export type BackupsOverview = z.infer<typeof BackupsOverviewSchema>;
