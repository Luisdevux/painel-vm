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
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
