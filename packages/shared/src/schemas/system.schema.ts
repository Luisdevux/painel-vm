import { z } from 'zod';

export const MongoConnectionStatusSchema = z.enum([
  'connected',
  'connecting',
  'disconnected',
  'disabled',
]);

export const SystemStatusSchema = z.object({
  version: z.string(),
  environment: z.enum(['development', 'production', 'test']),
  hostname: z.string(),
  platform: z.string(),
  arch: z.string(),
  release: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  nodeVersion: z.string(),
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
export type SystemStatus = z.infer<typeof SystemStatusSchema>;
export type DefaultDeployRuntime = z.infer<typeof DefaultDeployRuntimeSchema>;
export type PanelPreferences = z.infer<typeof PanelPreferencesSchema>;
export type UpdatePanelPreferencesBody = z.infer<typeof UpdatePanelPreferencesBodySchema>;
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
