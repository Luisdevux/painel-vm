import { z } from 'zod';

export const ImageUpdateSourceSchema = z.enum(['k3s', 'docker']);

export const ImageUpdateStatusSchema = z.enum([
  'up_to_date',
  'update_available',
  'pinned_digest',
  'local_only',
  'unknown',
  'error',
]);

export const ImageUpdateWorkloadKindSchema = z.enum([
  'deployment',
  'statefulset',
  'daemonset',
  'container',
]);

export const ImageUpdateItemSchema = z.object({
  id: z.string(),
  source: ImageUpdateSourceSchema,
  workloadName: z.string(),
  namespace: z.string().nullable(),
  workloadKind: ImageUpdateWorkloadKindSchema,
  containerName: z.string(),
  image: z.string(),
  registry: z.string(),
  repository: z.string(),
  tag: z.string(),
  localDigest: z.string().nullable(),
  remoteDigest: z.string().nullable(),
  status: ImageUpdateStatusSchema,
  canApply: z.boolean(),
  applyHint: z.string().nullable(),
  error: z.string().nullable(),
  checkedAt: z.string().datetime(),
});

export const ImageUpdatesOverviewSchema = z.object({
  checkedAt: z.string().datetime(),
  cached: z.boolean(),
  includeSystem: z.boolean().default(false),
  summary: z.object({
    total: z.number().int().nonnegative(),
    updatesAvailable: z.number().int().nonnegative(),
    upToDate: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
  }),
  items: z.array(ImageUpdateItemSchema),
});

export const ApplyImageUpdateBodySchema = z.object({
  source: ImageUpdateSourceSchema,
  namespace: z.string().trim().max(100).nullable().optional(),
  workloadKind: ImageUpdateWorkloadKindSchema,
  workloadName: z.string().trim().min(1).max(160),
  image: z.string().trim().min(1).max(300),
});

export const ApplyImageUpdateResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
});

export type ImageUpdateSource = z.infer<typeof ImageUpdateSourceSchema>;
export type ImageUpdateStatus = z.infer<typeof ImageUpdateStatusSchema>;
export type ImageUpdateWorkloadKind = z.infer<typeof ImageUpdateWorkloadKindSchema>;
export type ImageUpdateItem = z.infer<typeof ImageUpdateItemSchema>;
export type ImageUpdatesOverview = z.infer<typeof ImageUpdatesOverviewSchema>;
export type ApplyImageUpdateBody = z.infer<typeof ApplyImageUpdateBodySchema>;
export type ApplyImageUpdateResult = z.infer<typeof ApplyImageUpdateResultSchema>;
