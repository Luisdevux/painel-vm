import { z } from 'zod';

export const AuditStatusSchema = z.enum(['success', 'denied', 'error']);

export const AuditEntrySchema = z.object({
  id: z.string(),
  ts: z.string().datetime(),
  actorEmail: z.string(),
  action: z.string(),
  resource: z.string(),
  target: z.string().nullable(),
  elevated: z.boolean(),
  status: AuditStatusSchema,
  ip: z.string(),
  metadata: z.record(z.unknown()).optional(),
});

export const AuditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  resource: z.string().trim().max(80).optional(),
  status: AuditStatusSchema.optional(),
  elevated: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(120).optional(),
});

export const AuditListResponseSchema = z.object({
  source: z.enum(['mongodb', 'memory']),
  items: z.array(AuditEntrySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
});

export type AuditStatus = z.infer<typeof AuditStatusSchema>;
export type AuditEntry = z.infer<typeof AuditEntrySchema>;
export type AuditQuery = z.infer<typeof AuditQuerySchema>;
export type AuditListResponse = z.infer<typeof AuditListResponseSchema>;
