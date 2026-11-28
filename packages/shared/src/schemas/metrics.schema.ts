import { z } from 'zod';

export const MetricsRangeSchema = z.enum(['15m', '1h', '6h', '24h', '7d', '30d']);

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

export const MetricsHistoryQuerySchema = z.object({
  range: MetricsRangeSchema.default('1h'),
});

export const MetricsHistoryResponseSchema = z.object({
  range: MetricsRangeSchema,
  source: z.enum(['mongodb', 'memory']),
  points: z.array(HostMetricSnapshotSchema),
});

export type MetricsRange = z.infer<typeof MetricsRangeSchema>;
export type HostMetricSnapshot = z.infer<typeof HostMetricSnapshotSchema>;
export type MetricsHistoryQuery = z.infer<typeof MetricsHistoryQuerySchema>;
export type MetricsHistoryResponse = z.infer<typeof MetricsHistoryResponseSchema>;
