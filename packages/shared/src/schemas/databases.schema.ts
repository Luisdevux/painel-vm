import { z } from 'zod';

export const DatabaseEngineSchema = z.enum(['mongodb', 'postgres', 'redis']);

export const DatabaseInstanceSchema = z.object({
  id: z.string(),
  source: z.enum(['k8s', 'docker']),
  engine: DatabaseEngineSchema,
  name: z.string(),
  namespace: z.string().nullable(),
  podOrContainer: z.string(),
  containerName: z.string().nullable(),
  image: z.string(),
  status: z.string(),
  ready: z.boolean(),
});

export const DatabaseCatalogItemSchema = z.object({
  name: z.string(),
  sizeBytes: z.number().nonnegative().nullable(),
  collectionsOrTables: z.number().int().nonnegative().nullable(),
});

export const DatabaseInspectSchema = z.object({
  instance: DatabaseInstanceSchema,
  version: z.string().nullable(),
  totalSizeBytes: z.number().nonnegative().nullable(),
  connections: z.number().int().nonnegative().nullable(),
  uptimeSeconds: z.number().nonnegative().nullable(),
  databases: z.array(DatabaseCatalogItemSchema),
  rawSummary: z.string(),
});

export const DatabaseBackupToS3BodySchema = z.object({
  databaseName: z.string().trim().max(128).optional(),
  encrypt: z.boolean().optional(),
});

export type DatabaseEngine = z.infer<typeof DatabaseEngineSchema>;
export type DatabaseInstance = z.infer<typeof DatabaseInstanceSchema>;
export type DatabaseCatalogItem = z.infer<typeof DatabaseCatalogItemSchema>;
export type DatabaseInspect = z.infer<typeof DatabaseInspectSchema>;
export type DatabaseBackupToS3Body = z.infer<typeof DatabaseBackupToS3BodySchema>;
