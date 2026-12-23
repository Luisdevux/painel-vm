import { z } from 'zod';
import { BucketProviderSchema, S3_BUCKET_NAME_RE } from './buckets.schema.js';

/** Garage fica de fora: ele é administrado pela API própria, em garage.schema.ts. */
export const S3AccountProviderSchema = BucketProviderSchema.exclude(['garage']);
export type S3AccountProvider = z.infer<typeof S3AccountProviderSchema>;

export const S3AccountSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: S3AccountProviderSchema,
  endpoint: z.string(),
  region: z.string(),
  accessKeyIdPreview: z.string(),
});
export type S3Account = z.infer<typeof S3AccountSchema>;

const CredentialSchema = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[\x21-\x7e]*$/, 'Credencial com caracteres inválidos.')
    .default('');

export const S3AccountInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  provider: S3AccountProviderSchema,
  endpoint: z
    .string()
    .trim()
    .max(300)
    .regex(/^https?:\/\/[^\s/?#@]+\/?$/i, 'Use http(s)://endereço:porta, sem caminho.'),
  region: z
    .string()
    .trim()
    .regex(/^[\w-]{1,40}$/, 'Região inválida.'),
  accessKeyId: CredentialSchema(256),
  secretAccessKey: CredentialSchema(512),
});
export type S3AccountInput = z.infer<typeof S3AccountInputSchema>;

export const S3AccountBucketSchema = z.object({
  name: z.string(),
  panelConnectionId: z.string().nullable(),
});
export type S3AccountBucket = z.infer<typeof S3AccountBucketSchema>;

const BucketNameSchema = z
  .string()
  .regex(S3_BUCKET_NAME_RE, 'De 3 a 63 caracteres: letras minúsculas, números, pontos ou hífens.');

export const S3AccountBucketCreateSchema = z.object({ name: BucketNameSchema });
export const S3AccountParamsSchema = z.object({ id: z.string().regex(/^s3a_[a-f0-9]{12}$/) });
export const S3AccountBucketParamsSchema = S3AccountParamsSchema.extend({
  bucket: BucketNameSchema,
});
