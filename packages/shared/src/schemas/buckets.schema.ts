import { z } from 'zod';

export const BucketProviderSchema = z.enum([
  'garage',
  'minio',
  'r2',
  's3',
  'b2',
  'custom',
]);
export type BucketProvider = z.infer<typeof BucketProviderSchema>;

export const BucketConnectionPublicSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: BucketProviderSchema,
  endpoint: z.string(),
  port: z.number().int().min(1).max(65535).nullable(),
  useSsl: z.boolean(),
  resolvedEndpointUrl: z.string(),
  publicUrl: z.string(),
  region: z.string(),
  bucket: z.string(),
  accessKeyIdPreview: z.string(),
  hasSecretKey: z.boolean(),
  forcePathStyle: z.boolean(),
  allowInsecureTls: z.boolean(),
  readOnly: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BucketConnectionPublic = z.infer<typeof BucketConnectionPublicSchema>;

export const S3_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

export const BucketConnectionInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().trim().min(1).max(80),
  provider: BucketProviderSchema.default('garage'),
  endpoint: z.string().trim().min(1).max(300),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  useSsl: z.boolean().default(true),
  publicUrl: z.string().trim().max(400).optional().default(''),
  region: z.string().trim().min(1).max(64).default('garage'),
  bucket: z
    .string()
    .trim()
    .min(3)
    .max(63)
    .regex(S3_BUCKET_NAME_RE, 'Nome de bucket S3 inválido (use letras minúsculas, números, pontos ou hífens).'),
  accessKeyId: z.string().trim().max(256).optional(),
  secretAccessKey: z.string().trim().max(512).optional(),
  forcePathStyle: z.boolean().default(true),
  allowInsecureTls: z.boolean().default(false),
  readOnly: z.boolean().default(false),
});
export type BucketConnectionInput = z.infer<typeof BucketConnectionInputSchema>;

export const BucketTestConnectionInputSchema = z.object({
  connectionId: z.string().min(1).max(64).optional(),
  provider: BucketProviderSchema.default('garage'),
  endpoint: z.string().trim().min(1).max(300),
  port: z.number().int().min(1).max(65535).nullable().optional(),
  useSsl: z.boolean().default(true),
  region: z.string().trim().min(1).max(64).default('garage'),
  bucket: z
    .string()
    .trim()
    .max(63)
    .refine((v) => v === '' || S3_BUCKET_NAME_RE.test(v), 'Nome de bucket S3 inválido.')
    .optional()
    .default(''),
  accessKeyId: z.string().trim().max(256).optional(),
  secretAccessKey: z.string().trim().max(512).optional(),
  forcePathStyle: z.boolean().default(true),
  allowInsecureTls: z.boolean().default(false),
});
export type BucketTestConnectionInput = z.infer<typeof BucketTestConnectionInputSchema>;

export const BucketTestConnectionResultSchema = z.object({
  ok: z.boolean(),
  resolvedEndpointUrl: z.string(),
  latencyMs: z.number().int().nonnegative(),
  discoveredBuckets: z.array(z.string()).default([]),
  message: z.string(),
});
export type BucketTestConnectionResult = z.infer<typeof BucketTestConnectionResultSchema>;

export const BucketFolderItemSchema = z.object({
  prefix: z.string(),
  name: z.string(),
});
export type BucketFolderItem = z.infer<typeof BucketFolderItemSchema>;

export const BucketObjectItemSchema = z.object({
  key: z.string(),
  name: z.string(),
  sizeBytes: z.number().nonnegative(),
  lastModified: z.string().nullable(),
  etag: z.string().nullable(),
  extension: z.string().nullable(),
  previewKind: z.enum(['image', 'pdf', 'text', 'video', 'audio', 'none']),
});
export type BucketObjectItem = z.infer<typeof BucketObjectItemSchema>;

export const BucketListObjectsResponseSchema = z.object({
  connectionId: z.string(),
  bucket: z.string(),
  prefix: z.string(),
  folders: z.array(BucketFolderItemSchema),
  objects: z.array(BucketObjectItemSchema),
  isTruncated: z.boolean(),
  nextContinuationToken: z.string().nullable(),
  totalObjectsInPage: z.number().int().nonnegative(),
  totalBytesInPage: z.number().nonnegative(),
});
export type BucketListObjectsResponse = z.infer<typeof BucketListObjectsResponseSchema>;

export const BucketObjectMetadataSchema = z.object({
  key: z.string(),
  sizeBytes: z.number().nonnegative(),
  contentType: z.string(),
  etag: z.string().nullable(),
  lastModified: z.string().nullable(),
  publicUrl: z.string().nullable(),
  customMetadata: z.record(z.string(), z.string()),
});
export type BucketObjectMetadata = z.infer<typeof BucketObjectMetadataSchema>;

export const BucketMkdirBodySchema = z.object({
  prefix: z.string().trim().min(1).max(500),
});

export const BucketRenameBodySchema = z.object({
  fromKey: z.string().trim().min(1).max(1024),
  toKey: z.string().trim().min(1).max(1024),
});

export const BucketDeleteBatchBodySchema = z.object({
  keys: z.array(z.string().trim().min(1).max(1024)).min(1).max(200),
});

export const BucketPresignBodySchema = z.object({
  key: z.string().trim().min(1).max(1024),
  expiresInSeconds: z.number().int().min(60).max(86400).default(900),
});

export const BucketPresignResponseSchema = z.object({
  url: z.string(),
  expiresAt: z.string(),
});
export type BucketPresignResponse = z.infer<typeof BucketPresignResponseSchema>;
