import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CloudflareAccessAppSchema,
  CloudflareAccessAppsResponseSchema,
  CloudflareAnalyticsRangeSchema,
  CloudflareAnalyticsResponseSchema,
  CloudflareApiConfigPublicSchema,
  CloudflareDnsRecordSchema,
  CloudflareFirewallRuleSchema,
  CloudflareFirewallRulesResponseSchema,
  CloudflareTunnelRouteSchema,
  CloudflareTunnelStatusSchema,
  CloudflareZoneSettingsSchema,
  CreateCloudflareDnsBodySchema,
  CreateCloudflareFirewallRuleBodySchema,
  CreateHealthCheckBodySchema,
  DiskCleanupBodySchema,
  DiskCleanupResultSchema,
  DiskOverviewSchema,
  ExportCloudflareBlueprintBodySchema,
  ExportCloudflareBlueprintResponseSchema,
  HealthCheckDiscoverResponseSchema,
  HealthCheckHistoryRangeSchema,
  HealthCheckHistoryResponseSchema,
  HealthCheckListResponseSchema,
  HealthCheckTargetViewSchema,
  ImportCloudflareBlueprintBodySchema,
  ImportCloudflareBlueprintResultSchema,
  PreviewCloudflareBlueprintBodySchema,
  PreviewCloudflareBlueprintResponseSchema,
  PublishCloudflareAppBodySchema,
  PublicStatusPageResponseSchema,
  PurgeCloudflareCacheBodySchema,
  SaveCloudflareApiConfigBodySchema,
  SaveCloudflareTunnelRoutesBodySchema,
  StatusPageConfigSchema,
  StatusPageContextSchema,
  StatusPagePublishBodySchema,
  StatusPagePublishResultSchema,
  UpdateCloudflareZoneSettingsBodySchema,
  UpdateHealthCheckBodySchema,
  UpdateStatusPageConfigBodySchema,
  UpsertCloudflareAccessAppBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { CloudflareApiService } from '../../application/monitoring/cloudflare-api.service.js';
import type { CloudflareMonitorService } from '../../application/monitoring/cloudflare.service.js';
import type { DiskService } from '../../application/monitoring/disk.service.js';
import type { HealthCheckService } from '../../application/monitoring/health-check.service.js';
import type { AppEnv } from '../../config/env.js';
import { requireOwnerMiddleware, requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface MonitoringRoutesDeps {
  disk: DiskService;
  cloudflare: CloudflareMonitorService;
  cloudflareApi: CloudflareApiService;
  healthChecks: HealthCheckService;
  audit: AuditService;
  env?: Pick<AppEnv, 'CF_ACCESS_AUD' | 'PUBLIC_ORIGIN'>;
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
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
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

  // --- CLOUDFLARE ANALYTICS (GRAPHQL) ---
  typed.get(
    '/api/monitoring/cloudflare/api/analytics',
    {
      schema: {
        querystring: z.object({ range: CloudflareAnalyticsRangeSchema.default('24h') }),
        response: { 200: CloudflareAnalyticsResponseSchema },
      },
    },
    async (request) => deps.cloudflareApi.getZoneAnalytics(request.query.range),
  );

  // --- CLOUDFLARE ZONE SETTINGS & CACHE PURGE ---
  typed.get(
    '/api/monitoring/cloudflare/api/zone-settings',
    { schema: { response: { 200: CloudflareZoneSettingsSchema } } },
    async () => deps.cloudflareApi.getZoneSettings(),
  );

  typed.patch(
    '/api/monitoring/cloudflare/api/zone-settings',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: UpdateCloudflareZoneSettingsBodySchema,
        response: { 200: CloudflareZoneSettingsSchema },
      },
    },
    async (request) => {
      const updated = await deps.cloudflareApi.updateZoneSettings(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.zone.settings.update',
        resource: 'cloudflare-zone',
        target: Object.keys(request.body).join(', '),
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: request.body,
      });
      return updated;
    },
  );

  typed.post(
    '/api/monitoring/cloudflare/api/cache/purge',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: PurgeCloudflareCacheBodySchema },
    },
    async (request) => {
      const res = await deps.cloudflareApi.purgeCache(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.cache.purge',
        resource: 'cloudflare-cache',
        target: request.body.purgeEverything
          ? 'purge-everything'
          : `${request.body.files?.length ?? 0} URL(s)`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  // --- CLOUDFLARE ACCESS (ZERO TRUST SSO APPS) ---
  typed.get(
    '/api/monitoring/cloudflare/api/access/apps',
    { schema: { response: { 200: CloudflareAccessAppsResponseSchema } } },
    async () =>
      deps.cloudflareApi.listAccessApps(deps.env?.CF_ACCESS_AUD, deps.env?.PUBLIC_ORIGIN),
  );

  typed.post(
    '/api/monitoring/cloudflare/api/access/apps',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: UpsertCloudflareAccessAppBodySchema,
        response: { 201: CloudflareAccessAppSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.cloudflareApi.createOrUpdateAccessApp(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.access.app.create',
        resource: 'cloudflare-access',
        target: created.domain,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { emails: created.allowedEmails.length, domains: created.allowedEmailDomains.length },
      });
      return reply.status(201).send(created);
    },
  );

  typed.put(
    '/api/monitoring/cloudflare/api/access/apps/:appId',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        params: z.object({ appId: z.string().min(4).max(120) }),
        body: UpsertCloudflareAccessAppBodySchema,
        response: { 200: CloudflareAccessAppSchema },
      },
    },
    async (request) => {
      const updated = await deps.cloudflareApi.createOrUpdateAccessApp(
        request.body,
        request.params.appId,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.access.app.update',
        resource: 'cloudflare-access',
        target: updated.domain,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.delete(
    '/api/monitoring/cloudflare/api/access/apps/:appId',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: { params: z.object({ appId: z.string().min(4).max(120) }) },
    },
    async (request) => {
      await deps.cloudflareApi.deleteAccessApp(request.params.appId);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.access.app.delete',
        resource: 'cloudflare-access',
        target: request.params.appId,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- CLOUDFLARE FIREWALL / IP ACCESS RULES ---
  typed.get(
    '/api/monitoring/cloudflare/api/firewall/rules',
    { schema: { response: { 200: CloudflareFirewallRulesResponseSchema } } },
    async () => deps.cloudflareApi.listFirewallRules(),
  );

  typed.post(
    '/api/monitoring/cloudflare/api/firewall/rules',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateCloudflareFirewallRuleBodySchema,
        response: { 201: CloudflareFirewallRuleSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.cloudflareApi.createFirewallRule(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.firewall.rule.create',
        resource: 'cloudflare-firewall',
        target: `${created.mode}:${created.value}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/monitoring/cloudflare/api/firewall/rules/:ruleId',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: z.object({ ruleId: z.string().min(4).max(120) }) },
    },
    async (request) => {
      await deps.cloudflareApi.deleteFirewallRule(request.params.ruleId);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.firewall.rule.delete',
        resource: 'cloudflare-firewall',
        target: request.params.ruleId,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- CLOUDFLARE BLUEPRINT (EXPORT / PREVIEW / IMPORT JSON) ---
  typed.post(
    '/api/monitoring/cloudflare/api/blueprint/export',
    {
      schema: {
        body: ExportCloudflareBlueprintBodySchema,
        response: { 200: ExportCloudflareBlueprintResponseSchema },
      },
    },
    async (request) => {
      const exported = await deps.cloudflareApi.exportBlueprint(
        request.body,
        deps.env?.CF_ACCESS_AUD,
        deps.env?.PUBLIC_ORIGIN,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.blueprint.export',
        resource: 'cloudflare-blueprint',
        target: exported.fileName,
        elevated: false,
        status: 'success',
        ip: request.ip,
        metadata: {
          templatized: exported.blueprint.templatized,
          routes: exported.blueprint.tunnel.routes.length,
          dns: exported.blueprint.dnsRecords.length,
        },
      });
      return exported;
    },
  );

  typed.post(
    '/api/monitoring/cloudflare/api/blueprint/preview',
    {
      schema: {
        body: PreviewCloudflareBlueprintBodySchema,
        response: { 200: PreviewCloudflareBlueprintResponseSchema },
      },
    },
    async (request) =>
      deps.cloudflareApi.previewBlueprint(request.body, request.actor?.email ?? ''),
  );

  typed.post(
    '/api/monitoring/cloudflare/api/blueprint/import',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: ImportCloudflareBlueprintBodySchema,
        response: { 200: ImportCloudflareBlueprintResultSchema },
      },
    },
    async (request) => {
      const result = await deps.cloudflareApi.importBlueprint(
        request.body,
        request.actor?.email ?? '',
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'cloudflare.blueprint.import',
        resource: 'cloudflare-blueprint',
        target: result.resolvedDomain,
        elevated: true,
        status: result.ok ? 'success' : 'error',
        ip: request.ip,
        metadata: {
          mode: request.body.mode,
          sections: request.body.sections,
          summary: result.summary,
        },
      });
      return result;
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
    '/api/monitoring/health-checks/discover',
    {
      schema: { response: { 200: HealthCheckDiscoverResponseSchema } },
    },
    async () => deps.healthChecks.discoverCandidates(),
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

  typed.patch(
    '/api/monitoring/health-checks/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ id: z.string().min(1).max(80) }),
        body: UpdateHealthCheckBodySchema,
        response: { 200: HealthCheckTargetViewSchema },
      },
    },
    async (request) => {
      const updated = await deps.healthChecks.updateTarget(request.params.id, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.healthcheck.update',
        resource: 'healthcheck',
        target: updated.url,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: request.body,
      });
      return updated;
    },
  );

  typed.get(
    '/api/monitoring/status-page/config',
    {
      schema: { response: { 200: StatusPageConfigSchema } },
    },
    async () => deps.healthChecks.getStatusPageConfig(),
  );

  typed.get(
    '/api/monitoring/status-page/context',
    {
      schema: { response: { 200: StatusPageContextSchema } },
    },
    async () => deps.healthChecks.getStatusPageContext(),
  );

  typed.put(
    '/api/monitoring/status-page/config',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: UpdateStatusPageConfigBodySchema,
        response: { 200: StatusPageConfigSchema },
      },
    },
    async (request) => {
      const saved = await deps.healthChecks.updateStatusPageConfig(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.status_page.update',
        resource: 'status-page',
        target: saved.publicHost ?? (saved.enabled ? 'enabled' : 'disabled'),
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: {
          enabled: saved.enabled,
          publicHost: saved.publicHost,
          title: saved.title,
          showServiceHosts: saved.showServiceHosts,
        },
      });
      return saved;
    },
  );

  typed.post(
    '/api/monitoring/status-page/publish',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: StatusPagePublishBodySchema,
        response: { 200: StatusPagePublishResultSchema },
      },
    },
    async (request) => {
      const res = await deps.healthChecks.publishStatusPageCloudflare(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.status_page.publish',
        resource: 'status-page',
        target: res.hostname,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { tunnelService: res.tunnelService, dnsCreated: res.dnsCreated },
      });
      return res;
    },
  );

  typed.post(
    '/api/monitoring/status-page/unpublish',
    {
      preHandler: [requireSudoMiddleware],
    },
    async (request) => {
      const res = await deps.healthChecks.unpublishStatusPageCloudflare();
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.status_page.unpublish',
        resource: 'status-page',
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { message: res.message },
      });
      return res;
    },
  );

  typed.delete(
    '/api/monitoring/health-checks/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ id: z.string().min(1).max(80) }),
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

export async function registerPublicStatusRoutes(
  app: FastifyInstance,
  deps: { healthChecks: HealthCheckService },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/public/status',
    {
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: { response: { 200: PublicStatusPageResponseSchema } },
    },
    async (_request, reply) => {
      reply.header('Cache-Control', 'public, max-age=15');
      return deps.healthChecks.getPublicStatusPage();
    },
  );
}
