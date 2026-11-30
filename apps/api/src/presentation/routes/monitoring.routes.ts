import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CloudflareTunnelStatusSchema,
  CreateHealthCheckBodySchema,
  DiskCleanupBodySchema,
  DiskCleanupResultSchema,
  DiskOverviewSchema,
  HealthCheckHistoryRangeSchema,
  HealthCheckHistoryResponseSchema,
  HealthCheckListResponseSchema,
  HealthCheckTargetViewSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { CloudflareMonitorService } from '../../application/monitoring/cloudflare.service.js';
import type { DiskService } from '../../application/monitoring/disk.service.js';
import type { HealthCheckService } from '../../application/monitoring/health-check.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface MonitoringRoutesDeps {
  disk: DiskService;
  cloudflare: CloudflareMonitorService;
  healthChecks: HealthCheckService;
  audit: AuditService;
}

export async function registerMonitoringRoutes(
  app: FastifyInstance,
  deps: MonitoringRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/monitoring/disk',
    {
      schema: { response: { 200: DiskOverviewSchema } },
    },
    async () => deps.disk.getOverview(),
  );

  typed.post(
    '/api/monitoring/disk/cleanup',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: DiskCleanupBodySchema,
        response: { 200: DiskCleanupResultSchema },
      },
    },
    async (request) => {
      const result = await deps.disk.cleanup(request.body.target);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.disk.cleanup',
        resource: 'disk',
        target: request.body.target,
        elevated: true,
        status: result.ok ? 'success' : 'error',
        ip: request.ip,
        metadata: { imagesRemoved: result.imagesRemoved, aptCleaned: result.aptCleaned },
      });
      return result;
    },
  );

  typed.get(
    '/api/monitoring/cloudflare',
    {
      schema: { response: { 200: CloudflareTunnelStatusSchema } },
    },
    async () => deps.cloudflare.getStatus(),
  );

  typed.get(
    '/api/monitoring/health-checks',
    {
      schema: { response: { 200: HealthCheckListResponseSchema } },
    },
    async () => deps.healthChecks.listWithStatus(),
  );

  typed.get(
    '/api/monitoring/health-checks/:id/history',
    {
      schema: {
        params: z.object({ id: z.string().min(1).max(80) }),
        querystring: z.object({ range: HealthCheckHistoryRangeSchema.default('24h') }),
        response: { 200: HealthCheckHistoryResponseSchema },
      },
    },
    async (request) => deps.healthChecks.getTargetHistory(request.params.id, request.query.range),
  );

  typed.post(
    '/api/monitoring/health-checks',
    {
      schema: {
        body: CreateHealthCheckBodySchema,
        response: { 201: HealthCheckTargetViewSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.healthChecks.createTarget(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.healthcheck.create',
        resource: 'healthcheck',
        target: created.url,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/monitoring/health-checks/:id',
    {
      schema: {
        params: z.object({ id: z.string().regex(/^[a-fA-F0-9]{24}$/, 'ID inválido') }),
      },
    },
    async (request) => {
      await deps.healthChecks.deleteTarget(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.healthcheck.delete',
        resource: 'healthcheck',
        target: request.params.id,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post('/api/monitoring/health-checks/run', async () => {
    await deps.healthChecks.runAllChecks();
    return deps.healthChecks.listWithStatus();
  });
}
