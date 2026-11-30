import { z } from 'zod';

export const DockerOverviewSchema = z.object({
  available: z.boolean(),
  socketPath: z.string(),
  error: z.string().nullable(),
  serverVersion: z.string().nullable(),
  apiVersion: z.string().nullable(),
  os: z.string().nullable(),
  arch: z.string().nullable(),
  kernelVersion: z.string().nullable(),
  cpus: z.number().int().nonnegative(),
  memoryTotalBytes: z.number().nonnegative(),
  summary: z.object({
    containersTotal: z.number().int().nonnegative(),
    containersRunning: z.number().int().nonnegative(),
    containersPaused: z.number().int().nonnegative(),
    containersStopped: z.number().int().nonnegative(),
    imagesCount: z.number().int().nonnegative(),
    volumesCount: z.number().int().nonnegative(),
    networksCount: z.number().int().nonnegative(),
    stacksCount: z.number().int().nonnegative(),
  }),
});

export const DockerPortMappingSchema = z.object({
  ip: z.string().nullable(),
  privatePort: z.number().int(),
  publicPort: z.number().int().nullable(),
  type: z.string(),
});

export const DockerContainerSchema = z.object({
  id: z.string(),
  shortId: z.string(),
  name: z.string(),
  image: z.string(),
  state: z.string(),
  status: z.string(),
  createdAt: z.string().datetime(),
  ports: z.array(DockerPortMappingSchema),
  networks: z.array(z.string()),
  composeProject: z.string().nullable(),
  composeService: z.string().nullable(),
  cpuPercent: z.number().nullable(),
  memUsageBytes: z.number().nullable(),
  memLimitBytes: z.number().nullable(),
});

export const DockerContainerInspectSchema = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string(),
  created: z.string(),
  state: z.object({
    status: z.string(),
    running: z.boolean(),
    paused: z.boolean(),
    restarting: z.boolean(),
    exitCode: z.number().int(),
    startedAt: z.string().nullable(),
  }),
  restartPolicy: z.string().nullable(),
  restartCount: z.number().int().nonnegative(),
  cmd: z.array(z.string()),
  entrypoint: z.array(z.string()),
  env: z.array(z.object({ key: z.string(), value: z.string(), masked: z.boolean() })),
  mounts: z.array(
    z.object({
      type: z.string(),
      source: z.string(),
      destination: z.string(),
      rw: z.boolean(),
    }),
  ),
  networks: z.array(
    z.object({
      name: z.string(),
      ipAddress: z.string().nullable(),
      gateway: z.string().nullable(),
    }),
  ),
  labels: z.record(z.string()),
});

export const DockerImageSchema = z.object({
  id: z.string(),
  shortId: z.string(),
  repoTags: z.array(z.string()),
  sizeBytes: z.number().nonnegative(),
  createdAt: z.string().datetime(),
  dangling: z.boolean(),
});

export const DockerVolumeSchema = z.object({
  name: z.string(),
  driver: z.string(),
  mountpoint: z.string(),
  scope: z.string(),
  createdAt: z.string().nullable(),
  labels: z.record(z.string()),
});

export const DockerNetworkSchema = z.object({
  id: z.string(),
  shortId: z.string(),
  name: z.string(),
  driver: z.string(),
  scope: z.string(),
  internal: z.boolean(),
  subnet: z.string().nullable(),
  gateway: z.string().nullable(),
  containersCount: z.number().int().nonnegative(),
  isSystem: z.boolean(),
});

export const DockerStackSchema = z.object({
  name: z.string(),
  dirPath: z.string().nullable(),
  composeFile: z.string().nullable(),
  editable: z.boolean(),
  status: z.enum(['running', 'partial', 'stopped']),
  runningServices: z.number().int().nonnegative(),
  totalServices: z.number().int().nonnegative(),
  services: z.array(z.string()),
  hasEnvFile: z.boolean(),
});

export const DockerStackFilesResponseSchema = z.object({
  name: z.string(),
  composeFile: z.string(),
  composeYaml: z.string(),
  envContent: z.string(),
});

// --- MUTATION BODIES ---
export const DockerContainerActionSchema = z.enum(['start', 'stop', 'restart', 'pause', 'unpause']);

export const DockerPullImageBodySchema = z.object({
  image: z.string().trim().min(1).max(256),
});

export const DockerCreateVolumeBodySchema = z.object({
  name: z.string().trim().min(1).max(128),
  driver: z.string().trim().min(1).max(64).default('local'),
});

export const DockerCreateNetworkBodySchema = z.object({
  name: z.string().trim().min(1).max(128),
  driver: z.enum(['bridge', 'overlay', 'macvlan', 'ipvlan']).default('bridge'),
  internal: z.boolean().default(false),
});

export const DockerSaveStackBodySchema = z.object({
  name: z.string().trim().min(1).max(63),
  composeYaml: z.string().min(10).max(512 * 1024),
  envContent: z.string().max(128 * 1024).default(''),
});

export const DockerStackActionSchema = z.enum(['up', 'down', 'restart', 'pull']);

export const DockerPruneTargetSchema = z.enum(['containers', 'images', 'volumes', 'networks', 'all']);

export const DockerPruneBodySchema = z.object({
  target: DockerPruneTargetSchema,
});

export const DockerPruneResultSchema = z.object({
  ok: z.boolean(),
  reclaimedBytes: z.number().nonnegative(),
  messages: z.array(z.string()),
});

export const DockerCreateContainerBodySchema = z.object({
  name: z.string().trim().min(1).max(128),
  image: z.string().trim().min(1).max(256),
  ports: z
    .array(
      z.object({
        hostPort: z.number().int().min(1).max(65535),
        containerPort: z.number().int().min(1).max(65535),
        protocol: z.enum(['tcp', 'udp']).default('tcp'),
      }),
    )
    .default([]),
  env: z.array(z.object({ key: z.string().min(1), value: z.string() })).default([]),
  volumes: z.array(z.object({ source: z.string().min(1), target: z.string().min(1) })).default([]),
  network: z.string().trim().max(128).optional(),
  restartPolicy: z.enum(['no', 'always', 'unless-stopped', 'on-failure']).default('unless-stopped'),
  startNow: z.boolean().default(true),
});

export const DockerRegistryLoginBodySchema = z.object({
  server: z.string().trim().min(1).max(253).default('https://index.docker.io/v1/'),
  username: z.string().trim().min(1).max(128),
  password: z.string().min(1).max(1024),
});

export const DockerStackTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  description: z.string(),
  defaultStackName: z.string(),
  composeYaml: z.string(),
  defaultEnv: z.string(),
});

export type DockerOverview = z.infer<typeof DockerOverviewSchema>;
export type DockerPortMapping = z.infer<typeof DockerPortMappingSchema>;
export type DockerContainer = z.infer<typeof DockerContainerSchema>;
export type DockerContainerInspect = z.infer<typeof DockerContainerInspectSchema>;
export type DockerImage = z.infer<typeof DockerImageSchema>;
export type DockerVolume = z.infer<typeof DockerVolumeSchema>;
export type DockerNetwork = z.infer<typeof DockerNetworkSchema>;
export type DockerStack = z.infer<typeof DockerStackSchema>;
export type DockerStackFilesResponse = z.infer<typeof DockerStackFilesResponseSchema>;
export type DockerContainerAction = z.infer<typeof DockerContainerActionSchema>;
export type DockerPullImageBody = z.infer<typeof DockerPullImageBodySchema>;
export type DockerCreateVolumeBody = z.infer<typeof DockerCreateVolumeBodySchema>;
export type DockerCreateNetworkBody = z.infer<typeof DockerCreateNetworkBodySchema>;
export type DockerSaveStackBody = z.infer<typeof DockerSaveStackBodySchema>;
export type DockerStackAction = z.infer<typeof DockerStackActionSchema>;
export type DockerPruneTarget = z.infer<typeof DockerPruneTargetSchema>;
export type DockerPruneResult = z.infer<typeof DockerPruneResultSchema>;
export type DockerCreateContainerBody = z.infer<typeof DockerCreateContainerBodySchema>;
export type DockerRegistryLoginBody = z.infer<typeof DockerRegistryLoginBodySchema>;
export type DockerStackTemplate = z.infer<typeof DockerStackTemplateSchema>;
