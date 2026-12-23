import { z } from 'zod';
import { S3_BUCKET_NAME_RE } from './buckets.schema.js';

export const GARAGE_BUCKET_ID_RE = /^[a-f0-9]{64}$/;
export const GARAGE_KEY_ID_RE = /^GK[a-f0-9]{24}$/;
/** `local` é o Garage do próprio cluster; os demais ficam no cofre. */
export const GARAGE_LOCAL_SERVER_ID = 'local';
const GARAGE_REMOTE_SERVER_ID_RE = /^grg_[a-f0-9]{12}$/;

const BucketNameSchema = z
  .string()
  .trim()
  .min(3)
  .max(63)
  .regex(S3_BUCKET_NAME_RE, 'Nome inválido (use letras minúsculas, números, pontos ou hífens).');

const KeyNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\w .:@-]+$/, 'Nome de key inválido (use letras, números, espaço, ponto, hífen ou _).');

export const GaragePermissionsSchema = z.object({
  read: z.boolean(),
  write: z.boolean(),
  owner: z.boolean(),
});
export type GaragePermissions = z.infer<typeof GaragePermissionsSchema>;

export const GarageBucketSchema = z.object({
  id: z.string(),
  name: z.string(),
  aliases: z.array(z.string()),
  publicHosts: z.array(z.string()),
  panelConnectionId: z.string().nullable(),
  objects: z.number(),
  bytes: z.number(),
  unfinishedUploads: z.number(),
  websiteAccess: z.boolean(),
  maxSizeBytes: z.number().nullable(),
  maxObjects: z.number().nullable(),
  keys: z.array(
    z.object({ accessKeyId: z.string(), name: z.string(), permissions: GaragePermissionsSchema }),
  ),
});
export type GarageBucket = z.infer<typeof GarageBucketSchema>;

export const GarageKeySchema = z.object({
  accessKeyId: z.string(),
  name: z.string(),
  canCreateBuckets: z.boolean(),
  panelConnections: z.array(z.string()),
});
export type GarageKey = z.infer<typeof GarageKeySchema>;

export const GarageOverviewSchema = z.object({
  version: z.string(),
  status: z.string(),
  nodesUp: z.number(),
  nodesTotal: z.number(),
  capacityBytes: z.number(),
  usedBytes: z.number(),
  s3Endpoint: z.string(),
  s3PublicEndpoint: z.string().nullable(),
  region: z.string(),
  publishZone: z.string().nullable(),
  publishBlockedReason: z.string().nullable(),
  buckets: z.array(GarageBucketSchema),
  keys: z.array(GarageKeySchema),
});
export type GarageOverview = z.infer<typeof GarageOverviewSchema>;

export const GarageKeySecretSchema = z.object({
  accessKeyId: z.string(),
  name: z.string(),
  secretAccessKey: z.string(),
});
export type GarageKeySecret = z.infer<typeof GarageKeySecretSchema>;

const HttpOriginSchema = z
  .string()
  .trim()
  .max(300)
  .regex(/^https?:\/\/[^\s/?#@]+\/?$/i, 'Use http(s)://endereço:porta, sem caminho.');
const OptionalHttpOriginSchema = z.union([z.literal(''), HttpOriginSchema]).default('');

export const GarageServerSchema = z.object({
  id: z.string(),
  name: z.string(),
  local: z.boolean(),
  adminUrl: z.string(),
  s3Url: z.string(),
  s3PublicUrl: z.string(),
  webUrl: z.string(),
  region: z.string(),
});
export type GarageServer = z.infer<typeof GarageServerSchema>;

export const GarageServerInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  adminUrl: HttpOriginSchema,
  adminToken: z
    .string()
    .trim()
    .max(512)
    .regex(/^[\x21-\x7e]*$/, 'Token inválido.')
    .default(''),
  s3Url: HttpOriginSchema,
  s3PublicUrl: OptionalHttpOriginSchema,
  webUrl: OptionalHttpOriginSchema,
  region: z
    .string()
    .trim()
    .regex(/^[\w-]{1,40}$/, 'Região inválida.')
    .default('garage'),
});
export type GarageServerInput = z.infer<typeof GarageServerInputSchema>;

export const GarageRemoteServerParamsSchema = z.object({
  serverId: z.string().regex(GARAGE_REMOTE_SERVER_ID_RE),
});
export const GarageServerParamsSchema = z.object({
  serverId: z.union([
    z.literal(GARAGE_LOCAL_SERVER_ID),
    z.string().regex(GARAGE_REMOTE_SERVER_ID_RE),
  ]),
});
export const GarageBucketParamsSchema = GarageServerParamsSchema.extend({
  id: z.string().regex(GARAGE_BUCKET_ID_RE),
});
export const GarageKeyParamsSchema = GarageServerParamsSchema.extend({
  id: z.string().regex(GARAGE_KEY_ID_RE),
});
export const GarageAliasParamsSchema = GarageBucketParamsSchema.extend({ alias: BucketNameSchema });

export const GarageBucketCreateSchema = z.object({ name: BucketNameSchema });
export const GarageAliasBodySchema = z.object({ alias: BucketNameSchema });

export const GarageQuotasBodySchema = z.object({
  maxSizeBytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
  maxObjects: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
});
export type GarageQuotasBody = z.infer<typeof GarageQuotasBodySchema>;

export const GaragePermissionsBodySchema = GaragePermissionsSchema.extend({
  accessKeyId: z.string().regex(GARAGE_KEY_ID_RE),
});
export type GaragePermissionsBody = z.infer<typeof GaragePermissionsBodySchema>;

export const GarageKeyCreateSchema = z.object({
  name: KeyNameSchema,
  canCreateBuckets: z.boolean().default(false),
});
export const GarageKeyUpdateSchema = z.object({
  name: KeyNameSchema,
  canCreateBuckets: z.boolean(),
});
export type GarageKeyUpdate = z.infer<typeof GarageKeyUpdateSchema>;

export const GarageConnectBodySchema = z.object({ readOnly: z.boolean().default(false) });

export const GaragePublishBodySchema = z.object({
  subdomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
      'Use só letras minúsculas, números e hífens, sem pontos.',
    ),
});
export const GaragePublishResultSchema = z.object({ url: z.string() });
export type GaragePublishResult = z.infer<typeof GaragePublishResultSchema>;
