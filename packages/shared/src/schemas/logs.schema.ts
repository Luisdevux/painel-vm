import { z } from 'zod';

export const UnifiedLogSourceTypeSchema = z.enum(['systemd', 'k8s', 'docker', 'file']);

export const UnifiedLogLevelSchema = z.enum(['error', 'warn', 'info', 'debug', 'unknown']);

export const UnifiedLogSourceItemSchema = z.object({
  id: z.string(),
  type: UnifiedLogSourceTypeSchema,
  label: z.string(),
  detail: z.string(),
  group: z.string(),
});

export const UnifiedLogSourcesResponseSchema = z.object({
  sources: z.array(UnifiedLogSourceItemSchema),
  generatedAt: z.string().datetime(),
});

export const UnifiedLogQueryBodySchema = z.object({
  sourceIds: z.array(z.string().min(3).max(260)).min(1, 'Selecione ao menos uma fonte').max(8),
  sinceMinutes: z.number().int().min(5).max(1440).default(60),
  levels: z.array(UnifiedLogLevelSchema).optional(),
  search: z.string().max(120).optional(),
  useRegex: z.boolean().default(false),
  limit: z.number().int().min(10).max(500).default(200),
});

export const UnifiedLogEntrySchema = z.object({
  id: z.string(),
  ts: z.string().datetime(),
  sourceId: z.string(),
  sourceType: UnifiedLogSourceTypeSchema,
  sourceLabel: z.string(),
  level: UnifiedLogLevelSchema,
  message: z.string(),
});

export const UnifiedLogSourceStatSchema = z.object({
  sourceId: z.string(),
  sourceLabel: z.string(),
  count: z.number().int().nonnegative(),
  error: z.string().nullable(),
});

export const UnifiedLogQueryResponseSchema = z.object({
  entries: z.array(UnifiedLogEntrySchema),
  countsByLevel: z.object({
    error: z.number().int().nonnegative(),
    warn: z.number().int().nonnegative(),
    info: z.number().int().nonnegative(),
    debug: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
  }),
  sourceStats: z.array(UnifiedLogSourceStatSchema),
  truncated: z.boolean(),
  queriedAt: z.string().datetime(),
});

export type UnifiedLogSourceType = z.infer<typeof UnifiedLogSourceTypeSchema>;
export type UnifiedLogLevel = z.infer<typeof UnifiedLogLevelSchema>;
export type UnifiedLogSourceItem = z.infer<typeof UnifiedLogSourceItemSchema>;
export type UnifiedLogSourcesResponse = z.infer<typeof UnifiedLogSourcesResponseSchema>;
export type UnifiedLogQueryBody = z.infer<typeof UnifiedLogQueryBodySchema>;
export type UnifiedLogEntry = z.infer<typeof UnifiedLogEntrySchema>;
export type UnifiedLogSourceStat = z.infer<typeof UnifiedLogSourceStatSchema>;
export type UnifiedLogQueryResponse = z.infer<typeof UnifiedLogQueryResponseSchema>;
