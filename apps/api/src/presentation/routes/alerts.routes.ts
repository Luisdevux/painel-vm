import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AlertChannelTestResultSchema,
  AlertChannelViewSchema,
  AlertMaintenanceWindowSchema,
  AlertRuleSchema,
  AlertsOverviewResponseSchema,
  CreateAlertChannelBodySchema,
  CreateAlertMaintenanceBodySchema,
  CreateAlertRuleBodySchema,
  UpdateAlertChannelBodySchema,
  UpdateAlertRuleBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { AlertsService } from '../../application/monitoring/alerts.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface AlertsRoutesDeps {
  alerts: AlertsService;
  audit: AuditService;
}

const IdParamSchema = z.object({ id: z.string().min(1).max(80) });

export async function registerAlertsRoutes(
  app: FastifyInstance,
  deps: AlertsRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/monitoring/alerts',
    {
      schema: { response: { 200: AlertsOverviewResponseSchema } },
    },
    async () => deps.alerts.getOverview(),
  );

  typed.post(
    '/api/monitoring/alerts/evaluate',
    {
      preHandler: [requireSudoMiddleware],
      schema: { response: { 200: AlertsOverviewResponseSchema } },
    },
    async (request) => {
      const res = await deps.alerts.evaluateNow();
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.evaluate',
        resource: 'alerts',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/monitoring/alerts/channels',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateAlertChannelBodySchema,
        response: { 201: AlertChannelViewSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.alerts.createChannel(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.channel.create',
        resource: 'alerts',
        target: `${created.type}:${created.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.patch(
    '/api/monitoring/alerts/channels/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: IdParamSchema,
        body: UpdateAlertChannelBodySchema,
        response: { 200: AlertChannelViewSchema },
      },
    },
    async (request) => {
      const updated = await deps.alerts.updateChannel(request.params.id, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.channel.update',
        resource: 'alerts',
        target: `${updated.type}:${updated.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.delete(
    '/api/monitoring/alerts/channels/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: IdParamSchema },
    },
    async (request) => {
      await deps.alerts.deleteChannel(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.channel.delete',
        resource: 'alerts',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/monitoring/alerts/channels/:id/test',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: IdParamSchema,
        response: { 200: AlertChannelTestResultSchema },
      },
    },
    async (request) => {
      const result = await deps.alerts.testChannel(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.channel.test',
        resource: 'alerts',
        target: request.params.id,
        elevated: true,
        status: result.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return result;
    },
  );

  typed.post(
    '/api/monitoring/alerts/rules',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateAlertRuleBodySchema,
        response: { 201: AlertRuleSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.alerts.createRule(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.rule.create',
        resource: 'alerts',
        target: `${created.metric}:${created.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.patch(
    '/api/monitoring/alerts/rules/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: IdParamSchema,
        body: UpdateAlertRuleBodySchema,
        response: { 200: AlertRuleSchema },
      },
    },
    async (request) => {
      const updated = await deps.alerts.updateRule(request.params.id, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.rule.update',
        resource: 'alerts',
        target: `${updated.metric}:${updated.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.delete(
    '/api/monitoring/alerts/rules/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: IdParamSchema },
    },
    async (request) => {
      await deps.alerts.deleteRule(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.rule.delete',
        resource: 'alerts',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/monitoring/alerts/maintenance',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateAlertMaintenanceBodySchema,
        response: { 201: AlertMaintenanceWindowSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.alerts.createMaintenanceWindow(
        request.body,
        request.actor!.email,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.maintenance.create',
        resource: 'alerts',
        target: created.reason.slice(0, 80),
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: {
          endsAt: created.endsAt,
          showOnStatusPage: created.showOnStatusPage,
          scope: created.ruleIds.length === 0 ? 'global' : `${created.ruleIds.length} regras`,
        },
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/monitoring/alerts/maintenance/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: IdParamSchema },
    },
    async (request) => {
      await deps.alerts.deleteMaintenanceWindow(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'monitoring.alerts.maintenance.delete',
        resource: 'alerts',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );
}
