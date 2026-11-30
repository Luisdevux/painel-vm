import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CloudflareApiConfigPublicSchema,
  CloudflareDnsRecordSchema,
  CloudflareTunnelRouteSchema,
  CloudflareTunnelStatusSchema,
  CreateCloudflareDnsBodySchema,
  CreateHealthCheckBodySchema,
  DiskCleanupBodySchema,
  DiskCleanupResultSchema,
  DiskOverviewSchema,
  HealthCheckHistoryRangeSchema,
  HealthCheckHistoryResponseSchema,
  HealthCheckListResponseSchema,
  HealthCheckTargetViewSchema,
  PublishCloudflareAppBodySchema,
  SaveCloudflareApiConfigBodySchema,
  SaveCloudflareTunnelRoutesBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { CloudflareApiService } from '../../application/monitoring/cloudflare-api.service.js';
import type { CloudflareMonitorService } from '../../application/monitoring/cloudflare.service.js';
import type { DiskService } from '../../application/monitoring/disk.service.js';
import type { HealthCheckService } from '../../application/monitoring/health-check.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface MonitoringRoutesDeps {
  disk: DiskService;
  cloudflare: CloudflareMonitorService;
  cloudflareApi: CloudflareApiService;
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

  // --- CLOUDFLARE API (TUNNEL PUBLIC HOSTNAMES + DNS) ---
  typed.get(
    '/api/monitoring/cloudflare/api/config',
    { schema: { response: { 200: CloudflareApiConfigPublicSchema } } },
    async () => deps.cloudflareApi.getPublicConfig(),
  );

  typed.put(
    '/api/monitoring/cloudflare/api/config',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: SaveCloudflareApiConfigBodySchema,
        response: { 200: CloudflareApiConfigPublicSchema },
      },
    },
    async (request) => {
      const saved = await deps.cloudflareApi.saveConfig(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.api.config',
        resource: 'cloudflare-api',
        target: saved.zoneName || saved.zoneId,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return saved;
    },
  );

  typed.get(
    '/api/monitoring/cloudflare/api/routes',
    {
      schema: {
        response: {
          200: z.object({
            configured: z.boolean(),
            routes: z.array(CloudflareTunnelRouteSchema),
          }),
        },
      },
    },
    async () => deps.cloudflareApi.getTunnelRoutes(),
  );

  typed.put(
    '/api/monitoring/cloudflare/api/routes',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: SaveCloudflareTunnelRoutesBodySchema,
        response: { 200: z.array(CloudflareTunnelRouteSchema) },
      },
    },
    async (request) => {
      const saved = await deps.cloudflareApi.saveTunnelRoutes(request.body.routes);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.tunnel.routes.save',
        resource: 'cloudflare-tunnel',
        target: `${saved.length} rota(s)`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return saved;
    },
  );

  typed.post(
    '/api/monitoring/cloudflare/api/publish',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: PublishCloudflareAppBodySchema },
    },
    async (request) => {
      const res = await deps.cloudflareApi.publishAppRoute(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.tunnel.publish',
        resource: 'cloudflare-tunnel',
        target: request.body.hostname,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { service: request.body.service, dnsCreated: res.dnsCreated },
      });
      return res;
    },
  );

  typed.get(
    '/api/monitoring/cloudflare/api/dns',
    {
      schema: {
        response: {
          200: z.object({
            configured: z.boolean(),
            records: z.array(CloudflareDnsRecordSchema),
          }),
        },
      },
    },
    async () => deps.cloudflareApi.listDnsRecords(),
  );

  typed.post(
    '/api/monitoring/cloudflare/api/dns',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateCloudflareDnsBodySchema,
        response: { 201: CloudflareDnsRecordSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.cloudflareApi.createDnsRecord(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.dns.create',
        resource: 'cloudflare-dns',
        target: `${created.type} ${created.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/monitoring/cloudflare/api/dns/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: z.object({ id: z.string().min(4).max(120) }) },
    },
    async (request) => {
      await deps.cloudflareApi.deleteDnsRecord(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.dns.delete',
        resource: 'cloudflare-dns',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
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
      preHandler: [requireSudoMiddleware],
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
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/monitoring/health-checks/:id',
    {
      preHandler: [requireSudoMiddleware],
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
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/monitoring/health-checks/run',
    {
      preHandler: [requireSudoMiddleware],
    },
    async (request) => {
      await deps.healthChecks.runAllChecks();
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.healthcheck.run',
        resource: 'healthcheck',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return deps.healthChecks.listWithStatus();
    },
  );
}
