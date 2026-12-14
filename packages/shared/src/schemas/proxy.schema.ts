import { z } from 'zod';

export const ReverseProxyEngineNameSchema = z.enum(['caddy', 'nginx']);

export const ReverseProxySiteSchema = z.object({
  engine: ReverseProxyEngineNameSchema,
  domains: z.array(z.string()),
  upstreams: z.array(z.string()),
  tlsEnabled: z.boolean(),
  enabled: z.boolean(),
  configPath: z.string(),
  tlsDaysRemaining: z.number().int().nullable(),
  tlsExpiresAt: z.string().datetime().nullable(),
  tlsIssuer: z.string().nullable(),
});

export const ReverseProxyConfigFileSchema = z.object({
  engine: ReverseProxyEngineNameSchema,
  path: z.string(),
  name: z.string(),
  sizeBytes: z.number().nonnegative(),
  enabled: z.boolean(),
  modifiedAt: z.string().datetime().nullable(),
});

export const ReverseProxyEngineSummarySchema = z.object({
  engine: ReverseProxyEngineNameSchema,
  installed: z.boolean(),
  active: z.boolean(),
  status: z.string(),
  version: z.string().nullable(),
  mainConfigPath: z.string(),
  sites: z.array(ReverseProxySiteSchema),
  files: z.array(ReverseProxyConfigFileSchema),
});

export const ReverseProxyOverviewSchema = z.object({
  available: z.boolean(),
  engines: z.array(ReverseProxyEngineSummarySchema),
  checkedAt: z.string().datetime(),
});

export const ReverseProxyFileResponseSchema = z.object({
  engine: ReverseProxyEngineNameSchema,
  path: z.string(),
  content: z.string(),
  sizeBytes: z.number().nonnegative(),
  modifiedAt: z.string().datetime().nullable(),
});

export const SaveReverseProxyFileBodySchema = z.object({
  engine: ReverseProxyEngineNameSchema,
  path: z.string().trim().min(5).max(300),
  content: z.string().max(512 * 1024),
  reloadAfterSave: z.boolean().default(true),
});

export const ReverseProxyEngineActionBodySchema = z.object({
  engine: ReverseProxyEngineNameSchema,
});

export const ReverseProxyActionResultSchema = z.object({
  ok: z.boolean(),
  engine: ReverseProxyEngineNameSchema,
  validated: z.boolean(),
  reloaded: z.boolean(),
  rolledBack: z.boolean().default(false),
  output: z.string(),
});

export type ReverseProxyEngineName = z.infer<typeof ReverseProxyEngineNameSchema>;
export type ReverseProxySite = z.infer<typeof ReverseProxySiteSchema>;
export type ReverseProxyConfigFile = z.infer<typeof ReverseProxyConfigFileSchema>;
export type ReverseProxyEngineSummary = z.infer<typeof ReverseProxyEngineSummarySchema>;
export type ReverseProxyOverview = z.infer<typeof ReverseProxyOverviewSchema>;
export type ReverseProxyFileResponse = z.infer<typeof ReverseProxyFileResponseSchema>;
export type SaveReverseProxyFileBody = z.infer<typeof SaveReverseProxyFileBodySchema>;
export type ReverseProxyEngineActionBody = z.infer<typeof ReverseProxyEngineActionBodySchema>;
export type ReverseProxyActionResult = z.infer<typeof ReverseProxyActionResultSchema>;
