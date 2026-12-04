import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  DeployCatalogResponseSchema,
  DeployRuntimeSchema,
  LaunchAppRequestSchema,
  LaunchAppResponseSchema,
  ManagedAppSummarySchema,
  PreviewAppResponseSchema,
  UndeployAppRequestSchema,
  UndeployAppResponseSchema,
} from '@vmcontrol/shared';
import type { AppCatalogService } from '../../application/apps/app-catalog.service.js';
import type { GuidedDeployService } from '../../application/apps/guided-deploy.service.js';
import type { AuditService } from '../../application/audit/audit.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface DeployRoutesDeps {
  catalog: AppCatalogService;
  deploy: GuidedDeployService;
  audit: AuditService;
}

export async function registerDeployRoutes(
  app: FastifyInstance,
  deps: DeployRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/deploy/catalog',
    {
      schema: { response: { 200: DeployCatalogResponseSchema } },
    },
    async () => deps.deploy.getCatalog(),
  );

  typed.get(
    '/api/deploy/apps',
    {
      schema: { response: { 200: z.array(ManagedAppSummarySchema) } },
    },
    async () => deps.deploy.listManagedApps(),
  );

  typed.post(
    '/api/deploy/generate-secret',
    {
      schema: { response: { 200: z.object({ secret: z.string() }) } },
    },
    async () => ({ secret: deps.catalog.generateStrongSecret() }),
  );

  typed.post(
    '/api/deploy/preview',
    {
      schema: {
        body: LaunchAppRequestSchema,
        response: { 200: PreviewAppResponseSchema },
      },
    },
    async (request) => deps.deploy.preview(request.body),
  );

  typed.post(
    '/api/deploy/launch',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: LaunchAppRequestSchema,
        response: { 201: LaunchAppResponseSchema },
      },
    },
    async (request, reply) => {
      const result = await deps.deploy.launch(request.body, request.actor?.email);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'deploy.app.launch',
        resource: request.body.runtime,
        target: result.id,
        elevated: true,
        status: 'success',
        metadata: {
          templateId: request.body.templateId,
          image: request.body.image,
          publicUrl: result.publicUrl,
        },
        ip: request.ip,
      });
      return reply.status(201).send(result);
    },
  );

  typed.delete(
    '/api/deploy/apps/:runtime/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({
          runtime: DeployRuntimeSchema,
          id: z.string().min(1).max(140),
        }),
        body: UndeployAppRequestSchema.optional(),
        response: { 200: UndeployAppResponseSchema },
      },
    },
    async (request) => {
      const body = UndeployAppRequestSchema.parse(request.body ?? {});
      const result = await deps.deploy.undeploy(request.params.runtime, request.params.id, body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'deploy.app.undeploy',
        resource: request.params.runtime,
        target: request.params.id,
        elevated: true,
        status: 'success',
        metadata: {
          deleteData: body.deleteData,
          unpublishRoute: body.unpublishRoute,
          removedCount: result.removedResources.length,
        },
        ip: request.ip,
      });
      return result;
    },
  );
}
