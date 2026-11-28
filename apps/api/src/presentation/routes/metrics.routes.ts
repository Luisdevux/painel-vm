import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  HostMetricSnapshotSchema,
  MetricsHistoryQuerySchema,
  MetricsHistoryResponseSchema,
} from '@vmcontrol/shared';
import type { MetricsCollector } from '../../application/metrics/metrics.collector.js';

export async function registerMetricsRoutes(
  app: FastifyInstance,
  collector: MetricsCollector,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/metrics/latest',
    {
      schema: { response: { 200: HostMetricSnapshotSchema } },
    },
    async () => collector.getLatest(),
  );

  typed.get(
    '/api/metrics/history',
    {
      schema: {
        querystring: MetricsHistoryQuerySchema,
        response: { 200: MetricsHistoryResponseSchema },
      },
    },
    async (request) => collector.getHistory(request.query.range),
  );
}
