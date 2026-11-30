import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  HostMetricSnapshotSchema,
  MetricsHistoryQuerySchema,
  MetricsHistoryResponseSchema,
  TopConsumersResponseSchema,
} from '@vmcontrol/shared';
import type { ProcessService } from '../../application/host/process.service.js';
import type { K8sWorkloadService } from '../../application/k8s/k8s-workload.service.js';
import type { MetricsCollector } from '../../application/metrics/metrics.collector.js';

function parseCpuMillicores(val: string | null): number {
  if (!val) return 0;
  const s = val.trim();
  if (s.endsWith('m')) return Number.parseFloat(s.slice(0, -1)) || 0;
  if (s.endsWith('n')) return (Number.parseFloat(s.slice(0, -1)) || 0) / 1_000_000;
  return (Number.parseFloat(s) || 0) * 1000;
}

function parseMemBytes(val: string | null): number {
  if (!val) return 0;
  const m = val.trim().match(/^([\d.]+)\s*([a-zA-Z]+)?$/);
  if (!m) return 0;
  const num = Number.parseFloat(m[1] ?? '0') || 0;
  const unit = (m[2] ?? '').toLowerCase();
  const mult: Record<string, number> = {
    '': 1,
    b: 1,
    k: 1000,
    kb: 1000,
    ki: 1024,
    kib: 1024,
    m: 1000 ** 2,
    mb: 1000 ** 2,
    mi: 1024 ** 2,
    mib: 1024 ** 2,
    g: 1000 ** 3,
    gb: 1000 ** 3,
    gi: 1024 ** 3,
    gib: 1024 ** 3,
  };
  return Math.round(num * (mult[unit] ?? 1));
}

export interface MetricsRoutesDeps {
  collector: MetricsCollector;
  processes: ProcessService;
  k8sWorkloads: K8sWorkloadService;
}

export async function registerMetricsRoutes(
  app: FastifyInstance,
  deps: MetricsRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/metrics/latest',
    {
      schema: { response: { 200: HostMetricSnapshotSchema } },
    },
    async () => deps.collector.getLatest(),
  );

  typed.get(
    '/api/metrics/history',
    {
      schema: {
        querystring: MetricsHistoryQuerySchema,
        response: { 200: MetricsHistoryResponseSchema },
      },
    },
    async (request) => deps.collector.getHistory(request.query.range),
  );

  typed.get(
    '/api/metrics/top-consumers',
    {
      schema: { response: { 200: TopConsumersResponseSchema } },
    },
    async () => {
      const [procRes, podsRes] = await Promise.all([
        deps.processes.list(12).catch(() => ({ total: 0, running: 0, processes: [] })),
        deps.k8sWorkloads.listPods('all').catch(() => []),
      ]);

      const processes = procRes.processes.slice(0, 10).map((p) => ({
        pid: p.pid,
        user: p.user,
        command: p.command,
        cpuPercent: p.cpuPercent,
        memPercent: p.memPercent,
        rssBytes: p.rssBytes,
      }));

      const pods = podsRes
        .map((p) => ({
          namespace: p.namespace,
          name: p.name,
          phase: p.phase,
          restarts: p.restarts,
          cpuMillicores: Math.round(parseCpuMillicores(p.cpuUsage)),
          memBytes: parseMemBytes(p.memUsage),
          cpuUsage: p.cpuUsage,
          memUsage: p.memUsage,
        }))
        .sort((a, b) => b.memBytes - a.memBytes || b.cpuMillicores - a.cpuMillicores)
        .slice(0, 10);

      return {
        processes,
        pods,
        collectedAt: new Date().toISOString(),
      };
    },
  );
}
