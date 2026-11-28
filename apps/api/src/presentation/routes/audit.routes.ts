import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { AuditListResponseSchema, AuditQuerySchema } from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';

export async function registerAuditRoutes(
  app: FastifyInstance,
  audit: AuditService,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/audit',
    {
      schema: {
        querystring: AuditQuerySchema,
        response: { 200: AuditListResponseSchema },
      },
    },
    async (request) => audit.list(request.query),
  );
}
