import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { SystemStatusSchema } from '@vmcontrol/shared';
import type { SystemStatusService } from '../../application/system/system-status.service.js';

export async function registerSystemRoutes(
  app: FastifyInstance,
  systemStatus: SystemStatusService,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/system/status',
    {
      schema: { response: { 200: SystemStatusSchema } },
    },
    async () => systemStatus.getStatus(),
  );
}
