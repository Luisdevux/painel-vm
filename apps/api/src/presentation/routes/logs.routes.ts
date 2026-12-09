import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  UnifiedLogQueryBodySchema,
  UnifiedLogQueryResponseSchema,
  UnifiedLogSourcesResponseSchema,
} from '@vmcontrol/shared';
import type { LogExplorerService } from '../../application/monitoring/log-explorer.service.js';

export async function registerLogsRoutes(
  app: FastifyInstance,
  deps: { logExplorer: LogExplorerService },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/logs/sources',
    {
      schema: { response: { 200: UnifiedLogSourcesResponseSchema } },
    },
    async () => deps.logExplorer.listSources(),
  );

  typed.post(
    '/api/logs/query',
    {
      schema: {
        body: UnifiedLogQueryBodySchema,
        response: { 200: UnifiedLogQueryResponseSchema },
      },
    },
    async (request) => deps.logExplorer.queryLogs(request.body),
  );
}
