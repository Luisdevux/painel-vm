import { z } from 'zod';
import { AuthModeSchema } from './auth.schema.js';

export const MongoConnectionStatusSchema = z.enum([
  'connected',
  'connecting',
  'disconnected',
  'disabled',
]);

export const HostCapabilitiesSchema = z.object({
  systemd: z.boolean(),
  apt: z.boolean(),
  ufw: z.boolean(),
  docker: z.boolean(),
  k8s: z.boolean(),
  cloudflared: z.boolean(),
});

export const SystemStatusSchema = z.object({
  version: z.string(),
  environment: z.enum(['development', 'production', 'test']),
  authMode: AuthModeSchema.default('cloudflare'),
  hostname: z.string(),
  platform: z.string(),
  arch: z.string(),
  release: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  nodeVersion: z.string(),
  panelServiceName: z.string().default('vmcontrol.service'),
  aplicacoesRoot: z.string().default(''),
  capabilities: HostCapabilitiesSchema.optional(),
  services: z.object({
    mongodb: z.object({
      status: MongoConnectionStatusSchema,
      database: z.string().nullable(),
      lastError: z.string().nullable(),
    }),
    cloudflareAccess: z.object({
      enabled: z.boolean(),
      teamDomain: z.string(),
    }),
    k3s: z.object({
      kubeconfigPresent: z.boolean(),
    }),
  }),
});

export const DefaultDeployRuntimeSchema = z.enum(['auto', 'k3s', 'docker']);

export const PanelPreferencesSchema = z.object({
  sudoTtlSeconds: z.number().int().min(300).max(3600).default(900),
  metricsRetentionDays: z.number().int().min(7).max(90).default(30),
  displayTimezone: z.string().trim().min(1).max(64).default('America/Sao_Paulo'),
  defaultDeployRuntime: DefaultDeployRuntimeSchema.default('auto'),
  showBeginnerTips: z.boolean().default(true),
});

export const UpdatePanelPreferencesBodySchema = PanelPreferencesSchema.partial();

// --- Gestão & Migração do Banco MongoDB do Próprio Painel ---
export const PanelDbCollectionStatSchema = z.object({
  name: z.string(),
  label: z.string(),
  count: z.number().int().nonnegative(),
  sizeBytes: z.number().nonnegative(),
  isMetrics: z.boolean().default(false),
});

export const PanelDatabaseStatusSchema = z.object({
  status: MongoConnectionStatusSchema,
  source: z.enum(['panel-override', 'env', 'disabled']),
  hasEnvFallback: z.boolean(),
  maskedUri: z.string(),
  database: z.string().nullable(),
  host: z.string().nullable(),
  mongoVersion: z.string().nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  lastError: z.string().nullable(),
  updatedAt: z.string().nullable(),
  collections: z.array(PanelDbCollectionStatSchema),
  totalDocuments: z.number().int().nonnegative(),
  totalSizeBytes: z.number().nonnegative(),
});

export const PanelDatabaseUriBodySchema = z.object({
  uri: z.string().trim().min(12, 'Informe uma URI MongoDB válida.').max(1024),
});

export const PanelDatabaseTestResultSchema = z.object({
  ok: z.boolean(),
  maskedUri: z.string(),
  database: z.string(),
  host: z.string(),
  mongoVersion: z.string().nullable(),
  latencyMs: z.number().int().nonnegative(),
  existingCollections: z.array(
    z.object({
      name: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),
});

export const PanelDatabaseMigrateBodySchema = z.object({
  targetUri: z.string().trim().min(12).max(1024),
  collections: z.array(z.string().min(1).max(64)).min(1).max(20).optional(),
  includeMetrics: z.boolean().default(false),
  mode: z.enum(['upsert', 'replace']).default('upsert'),
  switchActive: z.boolean().default(true),
});

export const PanelDatabaseMigrateResultSchema = z.object({
  ok: z.boolean(),
  switched: z.boolean(),
  maskedTargetUri: z.string(),
  targetDatabase: z.string(),
  durationMs: z.number().int().nonnegative(),
  totalCopied: z.number().int().nonnegative(),
  migrated: z.array(
    z.object({
      name: z.string(),
      copied: z.number().int().nonnegative(),
      sourceCount: z.number().int().nonnegative(),
    }),
  ),
});

export const PanelDatabaseImportBodySchema = z.object({
  mode: z.enum(['upsert', 'replace']).default('upsert'),
  snapshot: z.object({
    format: z.literal('vmcontrol-mongo-snapshot-v1'),
    exportedAt: z.string(),
    sourceDatabase: z.string().nullable().optional(),
    collections: z.record(z.string(), z.array(z.unknown())),
  }),
});

export const ErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'SUDO_REQUIRED',
  'PIN_NOT_CONFIGURED',
  'PIN_LOCKED',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'NOT_FOUND',
  'CONFLICT',
  'PATH_DENIED',
  'COMMAND_DENIED',
  'COMMAND_FAILED',
  'DB_UNAVAILABLE',
  'INTERNAL_ERROR',
]);

export const ErrorResponseSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  details: z.unknown().optional(),
});

export type MongoConnectionStatus = z.infer<typeof MongoConnectionStatusSchema>;
export type HostCapabilities = z.infer<typeof HostCapabilitiesSchema>;
export type SystemStatus = z.infer<typeof SystemStatusSchema>;
export type DefaultDeployRuntime = z.infer<typeof DefaultDeployRuntimeSchema>;
export type PanelPreferences = z.infer<typeof PanelPreferencesSchema>;
export type UpdatePanelPreferencesBody = z.infer<typeof UpdatePanelPreferencesBodySchema>;
export type PanelDbCollectionStat = z.infer<typeof PanelDbCollectionStatSchema>;
export type PanelDatabaseStatus = z.infer<typeof PanelDatabaseStatusSchema>;
export type PanelDatabaseUriBody = z.infer<typeof PanelDatabaseUriBodySchema>;
export type PanelDatabaseTestResult = z.infer<typeof PanelDatabaseTestResultSchema>;
export type PanelDatabaseMigrateBody = z.infer<typeof PanelDatabaseMigrateBodySchema>;
export type PanelDatabaseMigrateResult = z.infer<typeof PanelDatabaseMigrateResultSchema>;
export type PanelDatabaseImportBody = z.infer<typeof PanelDatabaseImportBodySchema>;
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
