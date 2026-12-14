import type { FastifyInstance } from 'fastify';
import { OciCostRangeSchema, SaveOciConfigBodySchema } from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { OciCostService } from '../../application/monitoring/oci-cost.service.js';
import { requireOwnerMiddleware, requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export async function registerOciRoutes(
  app: FastifyInstance,
  deps: {
    oci: OciCostService;
    audit: AuditService;
  },
): Promise<void> {
  app.get('/api/oci/config', async () => deps.oci.getPublicConfig());

  app.post(
    '/api/oci/keypair/generate',
    { preHandler: [requireOwnerMiddleware, requireSudoMiddleware] },
    async (request, reply) => {
      const generated = await deps.oci.generateKeypair();
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'oci.keypair.generate',
        resource: 'oci',
        target: generated.fingerprint,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      reply.header('Cache-Control', 'no-store');
      return generated;
    },
  );

  app.put(
    '/api/oci/config',
    { preHandler: [requireOwnerMiddleware, requireSudoMiddleware] },
    async (request) => {
      const body = SaveOciConfigBodySchema.parse(request.body);
      const saved = await deps.oci.saveConfig(body);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'oci.config.update',
        resource: 'oci',
        target: `${saved.region} (${saved.fingerprint})`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return saved;
    },
  );

  app.delete(
    '/api/oci/config',
    { preHandler: [requireOwnerMiddleware, requireSudoMiddleware] },
    async (request) => {
      const res = await deps.oci.deleteConfig();
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'oci.config.delete',
        resource: 'oci',
        target: 'oci.config.v1',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  app.post(
    '/api/oci/test',
    { preHandler: [requireOwnerMiddleware, requireSudoMiddleware] },
    async (request) => {
      const res = await deps.oci.testConnection();
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'oci.connection.test',
        resource: 'oci',
        target: res.tenancyName ?? 'oci',
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { usageApiReachable: res.usageApiReachable, latencyMs: res.latencyMs },
      });
      return res;
    },
  );

  app.get('/api/oci/costs', async (request) => {
    const query = request.query as { range?: string; refresh?: string };
    const range = OciCostRangeSchema.catch('mtd').parse(query.range);
    const forceRefresh = query.refresh === 'true' || query.refresh === '1';
    return deps.oci.getCostOverview(range, { forceRefresh });
  });

  app.get('/api/oci/summary', async () => deps.oci.getQuickSummary());
}
