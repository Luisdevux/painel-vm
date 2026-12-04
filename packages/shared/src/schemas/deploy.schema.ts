import { z } from 'zod';

export const DeployRuntimeSchema = z.enum(['k3s', 'docker']);
export const ResourcePresetSchema = z.enum(['economic', 'standard', 'intense']);

export const AppCatalogFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string(),
  kind: z.enum(['text', 'password', 'number', 'select']),
  required: z.boolean().default(false),
  defaultValue: z.string().default(''),
  autoGenerateSecret: z.boolean().default(false),
  placeholder: z.string().default(''),
  options: z.array(z.string()).optional(),
  isSecret: z.boolean().default(false),
});

export const AppCatalogItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  tagline: z.string(),
  description: z.string(),
  image: z.string(),
  defaultPort: z.number().int().min(1).max(65535),
  defaultNamespace: z.string(),
  allowPublicExpose: z.boolean(),
  supportsStorage: z.boolean(),
  defaultStorageSize: z.string(),
  mountPath: z.string(),
  defaultPreset: ResourcePresetSchema,
  fields: z.array(AppCatalogFieldSchema),
});

export const DeployCatalogResponseSchema = z.object({
  items: z.array(AppCatalogItemSchema),
  runtimes: z.object({
    k3s: z.object({
      available: z.boolean(),
      namespaces: z.array(z.string()),
      ingressClasses: z.array(z.string()).default(['traefik']),
    }),
    docker: z.object({
      available: z.boolean(),
    }),
  }),
  cloudflare: z.object({
    configured: z.boolean(),
    zoneName: z.string(),
    tunnelMode: z.string(),
  }),
});

export const DeployEnvEntrySchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, 'Chave obrigatória')
    .max(128)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Nome de variável inválido (use letras, números e _)'),
  value: z.string().max(4096),
  isSecret: z.boolean().default(false),
});

export const LaunchAppRequestSchema = z.object({
  runtime: DeployRuntimeSchema,
  templateId: z.string().trim().min(1).max(64).default('custom'),
  name: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/,
      'Use apenas letras minúsculas, números e hífens (2-48 caracteres).',
    ),
  namespace: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'Namespace inválido.')
    .default('apps'),
  image: z.string().trim().min(1).max(256),
  port: z.number().int().min(1).max(65535).default(80),
  hostPort: z.number().int().min(1024).max(65535).optional(),
  replicas: z.number().int().min(1).max(10).default(1),
  resourcePreset: ResourcePresetSchema.default('standard'),
  fields: z.record(z.string()).default({}),
  extraEnv: z.array(DeployEnvEntrySchema).max(60).default([]),
  enableStorage: z.boolean().default(false),
  storageSize: z
    .string()
    .trim()
    .regex(/^\d+(?:Mi|Gi)$/, 'Use formato como 1Gi, 5Gi ou 512Mi')
    .default('2Gi'),
  mountPath: z
    .string()
    .trim()
    .regex(/^\/[^\r\n\0\s]*$/, 'Caminho de montagem deve começar com /')
    .default('/data'),
  imagePullSecret: z.string().trim().max(63).optional(),
  healthCheckPath: z
    .string()
    .trim()
    .max(128)
    .regex(/^\/[^\r\n\0\s]*$/, 'Rota de health-check deve começar com /')
    .optional(),
  ingressClass: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'IngressClass inválida.')
    .default('traefik'),
  exposePublic: z.boolean().default(false),
  publicHostname: z.string().trim().toLowerCase().max(253).optional(),
  createDnsCname: z.boolean().default(true),
  createHealthCheck: z.boolean().default(true),
  protectWithAccess: z.boolean().default(false),
  accessAllowedEmails: z.array(z.string().trim().email()).max(50).default([]),
});

export const PreviewAppFileSchema = z.object({
  filename: z.string(),
  content: z.string(),
  language: z.enum(['yaml', 'env']),
});

export const PreviewAppResponseSchema = z.object({
  runtime: DeployRuntimeSchema,
  files: z.array(PreviewAppFileSchema),
  warnings: z.array(z.string()),
});

export const LaunchStepResultSchema = z.object({
  step: z.string(),
  status: z.enum(['ok', 'skipped', 'warning', 'error']),
  message: z.string(),
});

export const GeneratedCredentialSchema = z.object({
  label: z.string(),
  key: z.string(),
  value: z.string(),
});

export const LaunchAppResponseSchema = z.object({
  ok: z.boolean(),
  runtime: DeployRuntimeSchema,
  id: z.string(),
  name: z.string(),
  namespace: z.string().nullable(),
  publicUrl: z.string().nullable(),
  steps: z.array(LaunchStepResultSchema),
  generatedCredentials: z.array(GeneratedCredentialSchema),
  notes: z.array(z.string()),
});

export const ManagedAppSummarySchema = z.object({
  id: z.string(),
  runtime: DeployRuntimeSchema,
  name: z.string(),
  templateId: z.string().nullable(),
  namespace: z.string().nullable(),
  image: z.string(),
  status: z.enum(['running', 'degraded', 'stopped']),
  replicasReady: z.number().int().nonnegative(),
  replicasDesired: z.number().int().nonnegative(),
  publicUrl: z.string().nullable(),
  hasStorage: z.boolean(),
  createdAt: z.string().nullable(),
});

export const UndeployAppRequestSchema = z.object({
  deleteData: z.boolean().default(false),
  unpublishRoute: z.boolean().default(true),
});

export const UndeployAppResponseSchema = z.object({
  ok: z.boolean(),
  removedResources: z.array(z.string()),
  warnings: z.array(z.string()),
});

export type DeployRuntime = z.infer<typeof DeployRuntimeSchema>;
export type ResourcePreset = z.infer<typeof ResourcePresetSchema>;
export type AppCatalogField = z.infer<typeof AppCatalogFieldSchema>;
export type AppCatalogItem = z.infer<typeof AppCatalogItemSchema>;
export type DeployCatalogResponse = z.infer<typeof DeployCatalogResponseSchema>;
export type DeployEnvEntry = z.infer<typeof DeployEnvEntrySchema>;
export type LaunchAppRequest = z.infer<typeof LaunchAppRequestSchema>;
export type PreviewAppResponse = z.infer<typeof PreviewAppResponseSchema>;
export type LaunchStepResult = z.infer<typeof LaunchStepResultSchema>;
export type GeneratedCredential = z.infer<typeof GeneratedCredentialSchema>;
export type LaunchAppResponse = z.infer<typeof LaunchAppResponseSchema>;
export type ManagedAppSummary = z.infer<typeof ManagedAppSummarySchema>;
export type UndeployAppRequest = z.infer<typeof UndeployAppRequestSchema>;
export type UndeployAppResponse = z.infer<typeof UndeployAppResponseSchema>;
