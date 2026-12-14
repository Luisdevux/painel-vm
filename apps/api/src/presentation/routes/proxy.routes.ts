import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ReverseProxyActionResultSchema,
  ReverseProxyEngineActionBodySchema,
  ReverseProxyEngineNameSchema,
  ReverseProxyFileResponseSchema,
  ReverseProxyOverviewSchema,
  SaveReverseProxyFileBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { ReverseProxyService } from '../../application/host/reverse-proxy.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface ProxyRoutesDeps {
  reverseProxy: ReverseProxyService;
  audit: AuditService;
}

const ReadFileQuerySchema = z.object({
  engine: ReverseProxyEngineNameSchema,
  path: z.string().trim().min(5).max(300),
});

export async function registerProxyRoutes(
  app: FastifyInstance,
  deps: ProxyRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/host/proxy/overview',
    {
      schema: { response: { 200: ReverseProxyOverviewSchema } },
    },
    async () => deps.reverseProxy.getOverview(),
  );

  typed.get(
    '/api/host/proxy/file',
    {
      schema: {
        querystring: ReadFileQuerySchema,
        response: { 200: ReverseProxyFileResponseSchema },
      },
    },
    async (request) =>
      deps.reverseProxy.readConfigFile(request.query.engine, request.query.path),
  );

  typed.post(
    '/api/host/proxy/validate',
    {
      schema: {
        body: ReverseProxyEngineActionBodySchema,
        response: { 200: ReverseProxyActionResultSchema },
      },
    },
    async (request) => deps.reverseProxy.validateConfig(request.body.engine),
  );

  typed.put(
    '/api/host/proxy/file',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: SaveReverseProxyFileBodySchema,
        response: { 200: ReverseProxyActionResultSchema },
      },
    },
    async (request) => {
      const result = await deps.reverseProxy.saveConfigFile(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.proxy.config.save',
        resource: request.body.engine,
        target: request.body.path,
        elevated: true,
        status: result.ok ? 'success' : 'error',
        ip: request.ip,
        metadata: {
          validated: result.validated,
          reloaded: result.reloaded,
          rolledBack: result.rolledBack,
        },
      });
      return result;
    },
  );

  typed.post(
    '/api/host/proxy/reload',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: ReverseProxyEngineActionBodySchema,
        response: { 200: ReverseProxyActionResultSchema },
      },
    },
    async (request) => {
      const result = await deps.reverseProxy.reloadEngine(request.body.engine);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.proxy.reload',
        resource: request.body.engine,
        target: `${request.body.engine}.service`,
        elevated: true,
        status: result.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return result;
    },
  );
}
