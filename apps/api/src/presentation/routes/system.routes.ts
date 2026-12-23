import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ConfigBundleSummarySchema,
  ExportConfigBundleBodySchema,
  ExportConfigBundleResponseSchema,
  ImportConfigApplyBodySchema,
  ImportConfigApplyResultSchema,
  ImportConfigPreviewBodySchema,
  OverviewLayoutSchema,
  PanelDatabaseImportBodySchema,
  PanelDatabaseMigrateBodySchema,
  PanelDatabaseMigrateResultSchema,
  PanelDatabaseStatusSchema,
  PanelDatabaseTestResultSchema,
  PanelDatabaseUriBodySchema,
  PanelPreferencesSchema,
  SidebarLayoutSchema,
  SystemStatusSchema,
  UpdatePanelPreferencesBodySchema,
  UserAppearanceResponseSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { AppearanceService } from '../../application/system/appearance.service.js';
import type { OverviewLayoutService } from '../../application/system/overview-layout.service.js';
import type { PanelConfigTransferService } from '../../application/system/panel-config-transfer.service.js';
import type { PanelDatabaseService } from '../../application/system/panel-database.service.js';
import type { PanelPreferencesService } from '../../application/system/panel-preferences.service.js';
import type { SidebarLayoutService } from '../../application/system/sidebar-layout.service.js';
import type { SystemStatusService } from '../../application/system/system-status.service.js';
import {
  requireOwnerMiddleware,
  requireSudoMiddleware,
} from '../middlewares/auth.middleware.js';

export interface SystemRoutesDeps {
  systemStatus: SystemStatusService;
  preferences: PanelPreferencesService;
  panelDatabase: PanelDatabaseService;
  configTransfer: PanelConfigTransferService;
  overviewLayout: OverviewLayoutService;
  sidebarLayout: SidebarLayoutService;
  appearance: AppearanceService;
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
    '/api/system/overview-layout',
    { schema: { response: { 200: OverviewLayoutSchema } } },
    async (request) => deps.overviewLayout.get(request.actor!.email),
  );

  typed.put(
    '/api/system/overview-layout',
    { schema: { body: OverviewLayoutSchema, response: { 200: OverviewLayoutSchema } } },
    async (request) => deps.overviewLayout.save(request.actor!.email, request.body),
  );

  typed.get(
    '/api/system/sidebar-layout',
    { schema: { response: { 200: SidebarLayoutSchema } } },
    async (request) => deps.sidebarLayout.get(request.actor!.email),
  );

  typed.put(
    '/api/system/sidebar-layout',
    { schema: { body: SidebarLayoutSchema, response: { 200: SidebarLayoutSchema } } },
    async (request) => deps.sidebarLayout.save(request.actor!.email, request.body),
  );

  typed.get(
    '/api/system/appearance',
    { schema: { response: { 200: UserAppearanceResponseSchema } } },
    async (request) => deps.appearance.get(request.actor!.email),
  );

  typed.put(
    '/api/system/appearance',
    {
      schema: {
        body: UserAppearanceResponseSchema,
        response: { 200: UserAppearanceResponseSchema },
      },
    },
    async (request) => deps.appearance.save(request.actor!.email, request.body),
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
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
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

  // --- GESTÃO & MIGRAÇÃO DO MONGODB DO PRÓPRIO PAINEL (OWNER + PIN) ---
  typed.get(
    '/api/system/database',
    { schema: { response: { 200: PanelDatabaseStatusSchema } } },
    async () => deps.panelDatabase.getStatus(),
  );

  typed.post(
    '/api/system/database/test',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: PanelDatabaseUriBodySchema,
        response: { 200: PanelDatabaseTestResultSchema },
      },
    },
    async (request) => {
      const res = await deps.panelDatabase.testUri(request.body.uri);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.database.test',
        resource: 'panel-database',
        target: res.maskedUri,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/system/database/switch',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: PanelDatabaseUriBodySchema,
        response: { 200: PanelDatabaseStatusSchema },
      },
    },
    async (request) => {
      const updated = await deps.panelDatabase.switchUriOnly(request.body.uri);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.database.switch',
        resource: 'panel-database',
        target: updated.maskedUri,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.post(
    '/api/system/database/reset-env',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: { response: { 200: PanelDatabaseStatusSchema } },
    },
    async (request) => {
      const updated = await deps.panelDatabase.resetToEnv();
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.database.reset-env',
        resource: 'panel-database',
        target: updated.maskedUri,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.post(
    '/api/system/database/migrate',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: PanelDatabaseMigrateBodySchema,
        response: { 200: PanelDatabaseMigrateResultSchema },
      },
    },
    async (request) => {
      const res = await deps.panelDatabase.migrateAndSwitch(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.database.migrate',
        resource: 'panel-database',
        target: res.maskedTargetUri,
        elevated: true,
        status: 'success',
        metadata: {
          totalCopied: res.totalCopied,
          switched: res.switched,
          mode: request.body.mode,
        },
        ip: request.ip,
      });
      return res;
    },
  );

  typed.get(
    '/api/system/database/export',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        querystring: z.object({
          includeMetrics: z
            .enum(['true', 'false'])
            .default('false')
            .transform((v) => v === 'true'),
        }),
      },
    },
    async (request, reply) => {
      const snapshot = await deps.panelDatabase.exportSnapshot(request.query.includeMetrics);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.database.export',
        resource: 'panel-database',
        target: snapshot.sourceDatabase ?? 'mongodb',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      const stamp = new Date().toISOString().slice(0, 10);
      reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="vmcontrol-db-snapshot-${stamp}.json"`);
      return reply.send(JSON.stringify(snapshot, null, 2));
    },
  );

  typed.post(
    '/api/system/database/import',
    {
      bodyLimit: 32 * 1024 * 1024,
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: { body: PanelDatabaseImportBodySchema },
    },
    async (request) => {
      const res = await deps.panelDatabase.importSnapshot(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.database.import',
        resource: 'panel-database',
        target: `${res.totalImported} doc(s)`,
        elevated: true,
        status: 'success',
        metadata: { mode: request.body.mode },
        ip: request.ip,
      });
      return res;
    },
  );

  // --- EXPORT / IMPORT CRIPTOGRAFADO DA CONFIGURAÇÃO DO PAINEL (OWNER + PIN) ---
  typed.post(
    '/api/system/config/export',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: ExportConfigBundleBodySchema,
        response: { 200: ExportConfigBundleResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.configTransfer.exportBundle(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.config.export',
        resource: 'system',
        target: res.fileName,
        elevated: true,
        status: 'success',
        metadata: { includeSecrets: request.body.includeSecrets },
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/system/config/import/preview',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: ImportConfigPreviewBodySchema,
        response: { 200: ConfigBundleSummarySchema },
      },
    },
    async (request) => deps.configTransfer.previewImport(request.body),
  );

  typed.post(
    '/api/system/config/import/apply',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: ImportConfigApplyBodySchema,
        response: { 200: ImportConfigApplyResultSchema },
      },
    },
    async (request) => {
      const res = await deps.configTransfer.applyImport(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'system.config.import',
        resource: 'system',
        target: request.body.sections.join(', '),
        elevated: true,
        status: 'success',
        metadata: res.restored,
        ip: request.ip,
      });
      return res;
    },
  );
}
