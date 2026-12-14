import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ApplyImageUpdateBodySchema,
  ApplyImageUpdateResultSchema,
  ImageUpdatesOverviewSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { ImageUpdatesService } from '../../application/monitoring/image-updates.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface ImageUpdatesRoutesDeps {
  imageUpdates: ImageUpdatesService;
  audit: AuditService;
}

const OverviewQuerySchema = z.object({
  force: z
    .union([z.literal('true'), z.literal('1'), z.literal('false'), z.literal('0')])
    .optional(),
  includeSystem: z
    .union([z.literal('true'), z.literal('1'), z.literal('false'), z.literal('0')])
    .optional(),
});

export async function registerImageUpdatesRoutes(
  app: FastifyInstance,
  deps: ImageUpdatesRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/monitoring/image-updates',
    {
      schema: {
        querystring: OverviewQuerySchema,
        response: { 200: ImageUpdatesOverviewSchema },
      },
    },
    async (request) => {
      const force = request.query.force === 'true' || request.query.force === '1';
      const includeSystem =
        request.query.includeSystem === 'true' || request.query.includeSystem === '1';
      return deps.imageUpdates.getOverview({ force, includeSystem });
    },
  );

  typed.post(
    '/api/monitoring/image-updates/apply',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: ApplyImageUpdateBodySchema,
        response: { 200: ApplyImageUpdateResultSchema },
      },
    },
    async (request) => {
      const result = await deps.imageUpdates.applyUpdate(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.image_updates.apply',
        resource: request.body.source,
        target: request.body.namespace
          ? `${request.body.namespace}/${request.body.workloadKind}/${request.body.workloadName}`
          : request.body.workloadName,
        elevated: true,
        status: result.ok ? 'success' : 'error',
        ip: request.ip,
        metadata: { image: request.body.image },
      });
      return result;
    },
  );
}
