import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CommandSnippetSchema,
  CreateSnippetBodySchema,
  UpdateSnippetBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { SnippetsService } from '../../application/snippets/snippets.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

const SnippetIdParamsSchema = z.object({
  id: z.string().regex(/^[a-fA-F0-9]{24}$/, 'ID inválido'),
});

export async function registerSnippetsRoutes(
  app: FastifyInstance,
  snippets: SnippetsService,
  audit: AuditService,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/snippets',
    {
      schema: { response: { 200: z.array(CommandSnippetSchema) } },
    },
    async () => snippets.list(),
  );

  typed.post(
    '/api/snippets',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateSnippetBodySchema,
        response: { 201: CommandSnippetSchema },
      },
    },
    async (request, reply) => {
      const created = await snippets.create(request.body);
      await audit.record({
        actorEmail: request.actor!.email,
        action: 'snippets.create',
        resource: 'snippets',
        target: created.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.put(
    '/api/snippets/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: SnippetIdParamsSchema,
        body: UpdateSnippetBodySchema,
        response: { 200: CommandSnippetSchema },
      },
    },
    async (request) => {
      const updated = await snippets.update(request.params.id, request.body);
      await audit.record({
        actorEmail: request.actor!.email,
        action: 'snippets.update',
        resource: 'snippets',
        target: updated.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.delete(
    '/api/snippets/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: SnippetIdParamsSchema,
      },
    },
    async (request) => {
      await snippets.remove(request.params.id);
      await audit.record({
        actorEmail: request.actor!.email,
        action: 'snippets.delete',
        resource: 'snippets',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );
}
