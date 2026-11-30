import { z } from 'zod';

export const MetricsRangeSchema = z.enum(['15m', '1h', '6h', '24h', '7d', '30d']);

export const DiskIoMetricsSchema = z.object({
  readBytesPerSec: z.number().nonnegative(),
  writeBytesPerSec: z.number().nonnegative(),
  readIops: z.number().nonnegative(),
  writeIops: z.number().nonnegative(),
  ioBusyPercent: z.number().min(0).max(100),
});

export const HostMetricSnapshotSchema = z.object({
  ts: z.string().datetime(),
  cpu: z.object({
    totalPercent: z.number(),
    userPercent: z.number(),
    systemPercent: z.number(),
    iowaitPercent: z.number(),
    cores: z.number().int().positive(),
    perCorePercent: z.array(z.number()),
  }),
  memory: z.object({
    totalBytes: z.number().nonnegative(),
    usedBytes: z.number().nonnegative(),
    availableBytes: z.number().nonnegative(),
    cachedBytes: z.number().nonnegative(),
    shmemBytes: z.number().nonnegative(),
    usedPercent: z.number(),
    swapTotalBytes: z.number().nonnegative(),
    swapUsedBytes: z.number().nonnegative(),
  }),
  load: z.object({
    load1: z.number(),
    load5: z.number(),
    load15: z.number(),
  }),
  disk: z.object({
    mount: z.string(),
    totalBytes: z.number().nonnegative(),
    usedBytes: z.number().nonnegative(),
    availableBytes: z.number().nonnegative(),
    usedPercent: z.number(),
  }),
  diskIo: DiskIoMetricsSchema.optional(),
  network: z.object({
    rxBytesPerSec: z.number().nonnegative(),
    txBytesPerSec: z.number().nonnegative(),
  }),
  keepalive: z.object({
    active: z.boolean(),
    ramReservedMb: z.number().nonnegative(),
    cpuBurnActive: z.boolean(),
  }),
});

export const TopConsumerProcessSchema = z.object({
  pid: z.number().int(),
  user: z.string(),
  command: z.string(),
  cpuPercent: z.number().nonnegative(),
  memPercent: z.number().nonnegative(),
  rssBytes: z.number().nonnegative(),
});

export const TopConsumerPodSchema = z.object({
  namespace: z.string(),
  name: z.string(),
  phase: z.string(),
  restarts: z.number().int().nonnegative(),
  cpuMillicores: z.number().nonnegative(),
  memBytes: z.number().nonnegative(),
  cpuUsage: z.string().nullable(),
  memUsage: z.string().nullable(),
});

export const TopConsumersResponseSchema = z.object({
  processes: z.array(TopConsumerProcessSchema),
  pods: z.array(TopConsumerPodSchema),
  collectedAt: z.string().datetime(),
});

export const MetricsHistoryQuerySchema = z.object({
  range: MetricsRangeSchema.default('1h'),
});

export const MetricsHistoryResponseSchema = z.object({
  range: MetricsRangeSchema,
  source: z.enum(['mongodb', 'memory']),
  points: z.array(HostMetricSnapshotSchema),
});

export type MetricsRange = z.infer<typeof MetricsRangeSchema>;
export type DiskIoMetrics = z.infer<typeof DiskIoMetricsSchema>;
export type HostMetricSnapshot = z.infer<typeof HostMetricSnapshotSchema>;
export type TopConsumerProcess = z.infer<typeof TopConsumerProcessSchema>;
export type TopConsumerPod = z.infer<typeof TopConsumerPodSchema>;
export type TopConsumersResponse = z.infer<typeof TopConsumersResponseSchema>;
export type MetricsHistoryQuery = z.infer<typeof MetricsHistoryQuerySchema>;
export type MetricsHistoryResponse = z.infer<typeof MetricsHistoryResponseSchema>;
