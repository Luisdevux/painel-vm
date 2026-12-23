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

export const DatabaseSchemaEntitySchema = z.object({
  name: z.string(),
  schema: z.string().nullable().optional(),
  kind: z.enum(['table', 'collection', 'key']),
  rowOrDocCount: z.number().int().nonnegative().nullable(),
  sizeBytes: z.number().nonnegative().nullable(),
  keyType: z.string().nullable().optional(),
  ttlSeconds: z.number().int().nullable().optional(),
});

export const DatabaseSchemaResponseSchema = z.object({
  engine: DatabaseEngineSchema,
  database: z.string(),
  entities: z.array(DatabaseSchemaEntitySchema),
  nextCursor: z.string().nullable().optional(),
});

/** Tabelas (ou coleções), colunas e ligações de um banco, para o desenho do modelo ER. */
export const DatabaseModelSchema = z.object({
  engine: DatabaseEngineSchema,
  database: z.string(),
  tables: z.array(
    z.object({
      id: z.string(),
      schema: z.string().nullable(),
      name: z.string(),
      rowCount: z.number().nonnegative().nullable(),
      columns: z.array(
        z.object({
          name: z.string(),
          type: z.string(),
          isNullable: z.boolean(),
          isPrimary: z.boolean(),
          isUnique: z.boolean(),
        }),
      ),
    }),
  ),
  relations: z.array(
    z.object({
      name: z.string(),
      from: z.string(),
      fromColumns: z.array(z.string()),
      to: z.string(),
      toColumns: z.array(z.string()),
      isInferred: z.boolean(),
    }),
  ),
  isTruncated: z.boolean(),
});

export const DatabaseQueryBodySchema = z.object({
  database: z.string().trim().max(128).optional(),
  // Postgres SQL (somente leitura: SELECT / WITH / EXPLAIN / SHOW)
  sql: z.string().trim().max(8_000).optional(),
  // MongoDB find estruturado
  collection: z.string().trim().max(128).optional(),
  filterJson: z.string().trim().max(4_000).optional(),
  sortJson: z.string().trim().max(1_000).optional(),
  // Redis inspeção de chave
  redisKey: z.string().max(512).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  skip: z.number().int().min(0).max(10_000).default(0),
});

export const DatabaseQueryResultSchema = z.object({
  engine: DatabaseEngineSchema,
  database: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())),
  rowCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  redisMeta: z
    .object({
      key: z.string(),
      type: z.string(),
      ttlSeconds: z.number().int(),
      value: z.unknown(),
    })
    .nullable()
    .optional(),
});

export type DatabaseEngine = z.infer<typeof DatabaseEngineSchema>;
export type DatabaseInstance = z.infer<typeof DatabaseInstanceSchema>;
export type DatabaseCatalogItem = z.infer<typeof DatabaseCatalogItemSchema>;
export type DatabaseInspect = z.infer<typeof DatabaseInspectSchema>;
export type DatabaseBackupToS3Body = z.infer<typeof DatabaseBackupToS3BodySchema>;
export type DatabaseSchemaEntity = z.infer<typeof DatabaseSchemaEntitySchema>;
export type DatabaseSchemaResponse = z.infer<typeof DatabaseSchemaResponseSchema>;
export type DatabaseModel = z.infer<typeof DatabaseModelSchema>;
export type DatabaseModelTable = DatabaseModel['tables'][number];
export type DatabaseModelRelation = DatabaseModel['relations'][number];
export type DatabaseQueryBody = z.infer<typeof DatabaseQueryBodySchema>;
export type DatabaseQueryResult = z.infer<typeof DatabaseQueryResultSchema>;
