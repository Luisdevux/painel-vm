import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  PanelPreferencesSchema,
  SystemStatusSchema,
  UpdatePanelPreferencesBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { PanelPreferencesService } from '../../application/system/panel-preferences.service.js';
import type { SystemStatusService } from '../../application/system/system-status.service.js';
import {
  requireOwnerMiddleware,
  requireSudoMiddleware,
} from '../middlewares/auth.middleware.js';

export interface SystemRoutesDeps {
  systemStatus: SystemStatusService;
  preferences: PanelPreferencesService;
  audit: AuditService;
}

export async function registerSystemRoutes(
  app: FastifyInstance,
  deps: SystemRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/system/status',
    {
      schema: { response: { 200: SystemStatusSchema } },
    },
    async () => deps.systemStatus.getStatus(),
  );

  typed.get(
    '/api/system/preferences',
    {
      schema: { response: { 200: PanelPreferencesSchema } },
    },
    async () => deps.preferences.get(),
  );

  typed.put(
    '/api/system/preferences',
    {
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
      schema: {
        body: UpdatePanelPreferencesBodySchema,
        response: { 200: PanelPreferencesSchema },
      },
    },
    async (request) => {
      const updated = await deps.preferences.update(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.preferences.update',
        resource: 'system',
        elevated: true,
        status: 'success',
        metadata: request.body,
        ip: request.ip,
      });
      return updated;
    },
  );
}
