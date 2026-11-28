import { z } from 'zod';

export const K8sWorkloadKindSchema = z.enum(['deployment', 'statefulset', 'daemonset', 'cronjob']);

export const K8sNodeSummarySchema = z.object({
  name: z.string(),
  status: z.enum(['Ready', 'NotReady', 'Unknown']),
  roles: z.array(z.string()),
  version: z.string(),
  osImage: z.string(),
  kernelVersion: z.string(),
  containerRuntime: z.string(),
  internalIp: z.string().nullable(),
  cpuCapacity: z.string(),
  memoryCapacity: z.string(),
  createdAt: z.string().nullable(),
});

export const K8sNamespaceSummarySchema = z.object({
  name: z.string(),
  status: z.string(),
  isSystem: z.boolean(),
  podCount: z.number().int().nonnegative(),
  runningPodCount: z.number().int().nonnegative(),
  createdAt: z.string().nullable(),
});

export const K8sEventSchema = z.object({
  uid: z.string(),
  namespace: z.string(),
  type: z.string(),
  reason: z.string(),
  message: z.string(),
  involvedKind: z.string(),
  involvedName: z.string(),
  count: z.number().int().nonnegative(),
  lastTimestamp: z.string().nullable(),
});

export const K8sClusterOverviewSchema = z.object({
  connected: z.boolean(),
  error: z.string().nullable(),
  nodes: z.array(K8sNodeSummarySchema),
  namespaces: z.array(K8sNamespaceSummarySchema),
  summary: z.object({
    totalPods: z.number().int().nonnegative(),
    runningPods: z.number().int().nonnegative(),
    pendingPods: z.number().int().nonnegative(),
    failedPods: z.number().int().nonnegative(),
    totalDeployments: z.number().int().nonnegative(),
    totalStatefulSets: z.number().int().nonnegative(),
    totalDaemonSets: z.number().int().nonnegative(),
    totalServices: z.number().int().nonnegative(),
    totalIngresses: z.number().int().nonnegative(),
    totalPvcs: z.number().int().nonnegative(),
  }),
});

export const K8sContainerSpecSchema = z.object({
  name: z.string(),
  image: z.string(),
  cpuRequest: z.string().nullable(),
  cpuLimit: z.string().nullable(),
  memRequest: z.string().nullable(),
  memLimit: z.string().nullable(),
});

export const K8sWorkloadSchema = z.object({
  kind: K8sWorkloadKindSchema,
  namespace: z.string(),
  name: z.string(),
  desiredReplicas: z.number().int().nonnegative(),
  readyReplicas: z.number().int().nonnegative(),
  availableReplicas: z.number().int().nonnegative(),
  containers: z.array(K8sContainerSpecSchema),
  schedule: z.string().nullable(),
  suspended: z.boolean().nullable(),
  revision: z.number().int().nullable(),
  createdAt: z.string().nullable(),
});

export const K8sWorkloadRevisionSchema = z.object({
  revision: z.number().int().positive(),
  replicaSetName: z.string(),
  images: z.array(z.string()),
  createdAt: z.string().nullable(),
  isCurrent: z.boolean(),
});

export const K8sPodContainerStatusSchema = z.object({
  name: z.string(),
  image: z.string(),
  ready: z.boolean(),
  state: z.string(),
  reason: z.string().nullable(),
  restarts: z.number().int().nonnegative(),
});

export const K8sPodSchema = z.object({
  namespace: z.string(),
  name: z.string(),
  phase: z.string(),
  ready: z.boolean(),
  restarts: z.number().int().nonnegative(),
  nodeName: z.string().nullable(),
  podIp: z.string().nullable(),
  ownerKind: z.string().nullable(),
  ownerName: z.string().nullable(),
  cpuUsage: z.string().nullable(),
  memUsage: z.string().nullable(),
  containers: z.array(K8sPodContainerStatusSchema),
  createdAt: z.string().nullable(),
});

export const K8sPodDescribeSchema = z.object({
  pod: K8sPodSchema,
  labels: z.record(z.string()),
  annotationsCount: z.number().int().nonnegative(),
  serviceAccount: z.string().nullable(),
  hostNetwork: z.boolean(),
  qosClass: z.string().nullable(),
  conditions: z.array(
    z.object({
      type: z.string(),
      status: z.string(),
      reason: z.string().nullable(),
      message: z.string().nullable(),
    }),
  ),
  volumes: z.array(z.object({ name: z.string(), sourceType: z.string() })),
  events: z.array(K8sEventSchema),
});

export const K8sServiceSchema = z.object({
  namespace: z.string(),
  name: z.string(),
  type: z.string(),
  clusterIp: z.string().nullable(),
  ports: z.array(
    z.object({
      name: z.string().nullable(),
      protocol: z.string(),
      port: z.number().int(),
      targetPort: z.string(),
      nodePort: z.number().int().nullable(),
    }),
  ),
  selector: z.record(z.string()),
  createdAt: z.string().nullable(),
});

export const K8sIngressPathSchema = z.object({
  host: z.string(),
  path: z.string(),
  pathType: z.string(),
  serviceName: z.string(),
  servicePort: z.string(),
});

export const K8sIngressSchema = z.object({
  namespace: z.string(),
  name: z.string(),
  ingressClass: z.string().nullable(),
  hosts: z.array(z.string()),
  paths: z.array(K8sIngressPathSchema),
  createdAt: z.string().nullable(),
});

export const K8sConfigMapSchema = z.object({
  namespace: z.string(),
  name: z.string(),
  data: z.record(z.string()),
  keysCount: z.number().int().nonnegative(),
  createdAt: z.string().nullable(),
});

export const K8sSecretSummarySchema = z.object({
  namespace: z.string(),
  name: z.string(),
  type: z.string(),
  keys: z.array(z.object({ key: z.string(), sizeBytes: z.number().int().nonnegative() })),
  createdAt: z.string().nullable(),
});

export const K8sSecretRevealedSchema = z.object({
  namespace: z.string(),
  name: z.string(),
  type: z.string(),
  data: z.record(z.string()),
});

export const K8sPvcSchema = z.object({
  namespace: z.string(),
  name: z.string(),
  status: z.string(),
  capacity: z.string().nullable(),
  storageClass: z.string().nullable(),
  accessModes: z.array(z.string()),
  volumeName: z.string().nullable(),
  createdAt: z.string().nullable(),
});

// --- MUTATION BODIES ---
export const CreateNamespaceBodySchema = z.object({
  name: z.string().trim().min(1).max(63),
});

export const ScaleWorkloadBodySchema = z.object({
  replicas: z.number().int().min(0).max(50),
});

export const UpdateWorkloadImageBodySchema = z.object({
  containerName: z.string().trim().min(1).max(63),
  image: z.string().trim().min(1).max(256),
});

export const RollbackWorkloadBodySchema = z.object({
  revision: z.number().int().positive().optional(),
});

export const UpsertKeyValueBodySchema = z.object({
  data: z.record(z.string()),
  rolloutWorkloads: z.boolean().default(true),
});

export const CreateIngressBodySchema = z.object({
  name: z.string().trim().min(1).max(63),
  host: z.string().trim().min(3).max(253),
  path: z.string().trim().min(1).max(200).default('/'),
  serviceName: z.string().trim().min(1).max(63),
  servicePort: z.number().int().min(1).max(65535).default(80),
  ingressClass: z.string().trim().max(63).default('traefik'),
});

export const ApplyYamlBodySchema = z.object({
  yaml: z.string().min(10).max(512 * 1024),
  dryRun: z.boolean().default(false),
});

export const ApplyYamlResultSchema = z.object({
  dryRun: z.boolean(),
  applied: z.array(
    z.object({
      apiVersion: z.string(),
      kind: z.string(),
      namespace: z.string().nullable(),
      name: z.string(),
      action: z.enum(['created', 'updated', 'validated']),
    }),
  ),
});

export const K8sYamlQuerySchema = z.object({
  kind: z.enum([
    'Deployment',
    'StatefulSet',
    'DaemonSet',
    'CronJob',
    'Service',
    'Ingress',
    'ConfigMap',
    'PersistentVolumeClaim',
  ]),
  namespace: z.string().min(1).max(63),
  name: z.string().min(1).max(63),
});

export type K8sWorkloadKind = z.infer<typeof K8sWorkloadKindSchema>;
export type K8sNodeSummary = z.infer<typeof K8sNodeSummarySchema>;
export type K8sNamespaceSummary = z.infer<typeof K8sNamespaceSummarySchema>;
export type K8sEvent = z.infer<typeof K8sEventSchema>;
export type K8sClusterOverview = z.infer<typeof K8sClusterOverviewSchema>;
export type K8sWorkload = z.infer<typeof K8sWorkloadSchema>;
export type K8sWorkloadRevision = z.infer<typeof K8sWorkloadRevisionSchema>;
export type K8sPod = z.infer<typeof K8sPodSchema>;
export type K8sPodDescribe = z.infer<typeof K8sPodDescribeSchema>;
export type K8sService = z.infer<typeof K8sServiceSchema>;
export type K8sIngress = z.infer<typeof K8sIngressSchema>;
export type K8sConfigMap = z.infer<typeof K8sConfigMapSchema>;
export type K8sSecretSummary = z.infer<typeof K8sSecretSummarySchema>;
export type K8sSecretRevealed = z.infer<typeof K8sSecretRevealedSchema>;
export type K8sPvc = z.infer<typeof K8sPvcSchema>;
export type CreateNamespaceBody = z.infer<typeof CreateNamespaceBodySchema>;
export type ScaleWorkloadBody = z.infer<typeof ScaleWorkloadBodySchema>;
export type UpdateWorkloadImageBody = z.infer<typeof UpdateWorkloadImageBodySchema>;
export type RollbackWorkloadBody = z.infer<typeof RollbackWorkloadBodySchema>;
export type UpsertKeyValueBody = z.infer<typeof UpsertKeyValueBodySchema>;
export type CreateIngressBody = z.infer<typeof CreateIngressBodySchema>;
export type ApplyYamlBody = z.infer<typeof ApplyYamlBodySchema>;
export type ApplyYamlResult = z.infer<typeof ApplyYamlResultSchema>;
export type K8sYamlQuery = z.infer<typeof K8sYamlQuerySchema>;
