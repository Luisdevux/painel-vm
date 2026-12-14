import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CheckoutGitBranchBodySchema,
  CloneGitRepoBodySchema,
  CommandOutputResponseSchema,
  CreateDeployWebhookBodySchema,
  CreateDeployWebhookResponseSchema,
  DeployWebhookRunSchema,
  DeployWebhooksOverviewSchema,
  DeployWebhookViewSchema,
  GitRepoDetailsResponseSchema,
  GitRepoSummarySchema,
  RotateDeployWebhookSecretResponseSchema,
  SelfUpdateRollbackBodySchema,
  SelfUpdateStatusResponseSchema,
  SelfUpdateTriggerResponseSchema,
  UpdateDeployWebhookBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { DeployWebhooksService } from '../../application/host/deploy-webhooks.service.js';
import { sanitizeGitRemoteUrl, type GitReposService } from '../../application/host/git-repos.service.js';
import { ForbiddenError, ValidationError } from '../../domain/errors/app-error.js';
import { requireOwnerMiddleware, requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface GitRoutesDeps {
  gitRepos: GitReposService;
  webhooks: DeployWebhooksService;
  audit: AuditService;
}

const RepoParamSchema = z.object({ name: z.string().min(1).max(120) });
const WebhookIdParamSchema = z.object({ id: z.string().min(4).max(80) });

export async function registerGitRoutes(app: FastifyInstance, deps: GitRoutesDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // --- AUTO-DEPLOY / SELF-UPDATE DO PAINEL ---
  typed.get(
    '/api/host/self-update/status',
    {
      schema: {
        querystring: z.object({ fetch: z.enum(['true', 'false']).optional() }),
        response: { 200: SelfUpdateStatusResponseSchema },
      },
    },
    async (request) => deps.gitRepos.getSelfUpdateStatus(request.query.fetch === 'true'),
  );

  typed.post(
    '/api/host/self-update/run',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: { response: { 200: SelfUpdateTriggerResponseSchema } },
    },
    async (request) => {
      const res = await deps.gitRepos.triggerSelfUpdate();
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.panel.self_update',
        resource: 'panel',
        target: res.unitName,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/host/self-update/rollback',
    {
      preHandler: [requireOwnerMiddleware, requireSudoMiddleware],
      schema: {
        body: SelfUpdateRollbackBodySchema,
        response: { 200: SelfUpdateTriggerResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.gitRepos.rollbackSelfUpdate(request.body.targetCommit);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.panel.rollback',
        resource: 'panel',
        target: request.body.targetCommit,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  // --- HUB GIT (/aplicacoes) ---
  typed.get(
    '/api/host/git/repos',
    {
      schema: { response: { 200: z.array(GitRepoSummarySchema) } },
    },
    async () => deps.gitRepos.listRepos(),
  );

  typed.get(
    '/api/host/git/repos/:name',
    {
      schema: {
        params: RepoParamSchema,
        response: { 200: GitRepoDetailsResponseSchema },
      },
    },
    async (request) => deps.gitRepos.getRepoDetails(request.params.name),
  );

  typed.post(
    '/api/host/git/repos/:name/fetch',
    {
      schema: {
        params: RepoParamSchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) => deps.gitRepos.fetchRepo(request.params.name),
  );

  typed.post(
    '/api/host/git/repos/:name/pull',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: RepoParamSchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.gitRepos.pullRepo(request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.git.pull',
        resource: 'git',
        target: request.params.name,
        elevated: true,
        status: res.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/host/git/repos/:name/checkout',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: RepoParamSchema,
        body: CheckoutGitBranchBodySchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.gitRepos.checkoutBranch(request.params.name, request.body.branch);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.git.checkout',
        resource: 'git',
        target: `${request.params.name}:${request.body.branch}`,
        elevated: true,
        status: res.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/host/git/clone',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CloneGitRepoBodySchema,
        response: { 201: CommandOutputResponseSchema },
      },
    },
    async (request, reply) => {
      const res = await deps.gitRepos.cloneRepo(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.git.clone',
        resource: 'git',
        target: request.body.folderName,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { url: sanitizeGitRemoteUrl(request.body.url) },
      });
      return reply.status(201).send(res);
    },
  );

  // --- WEBHOOKS DE AUTO-DEPLOY ---
  typed.get(
    '/api/host/git/webhooks',
    {
      schema: { response: { 200: DeployWebhooksOverviewSchema } },
    },
    async () => deps.webhooks.getOverview(),
  );

  typed.post(
    '/api/host/git/webhooks',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateDeployWebhookBodySchema,
        response: { 201: CreateDeployWebhookResponseSchema },
      },
    },
    async (request, reply) => {
      if (request.body.postActionType === 'self_panel_update' && !request.actor?.isOwner) {
        throw new ForbiddenError('Apenas o administrador principal (Owner) pode criar webhooks de auto-atualização do painel.');
      }
      const created = await deps.webhooks.createWebhook(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.git.webhook.create',
        resource: 'git-webhook',
        target: `${created.webhook.name} (${created.webhook.repoName})`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.patch(
    '/api/host/git/webhooks/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: WebhookIdParamSchema,
        body: UpdateDeployWebhookBodySchema,
        response: { 200: DeployWebhookViewSchema },
      },
    },
    async (request) => {
      const overview = await deps.webhooks.getOverview();
      const existingWh = overview.webhooks.find((w) => w.id === request.params.id);
      if (
        (existingWh?.postActionType === 'self_panel_update' ||
          request.body.postActionType === 'self_panel_update') &&
        !request.actor?.isOwner
      ) {
        throw new ForbiddenError(
          'Apenas o administrador principal (Owner) pode alterar webhooks de auto-atualização do painel.',
        );
      }
      const updated = await deps.webhooks.updateWebhook(request.params.id, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.git.webhook.update',
        resource: 'git-webhook',
        target: updated.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.post(
    '/api/host/git/webhooks/:id/rotate-secret',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: WebhookIdParamSchema,
        response: { 200: RotateDeployWebhookSecretResponseSchema },
      },
    },
    async (request) => {
      const overview = await deps.webhooks.getOverview();
      const existingWh = overview.webhooks.find((w) => w.id === request.params.id);
      if (existingWh?.postActionType === 'self_panel_update' && !request.actor?.isOwner) {
        throw new ForbiddenError(
          'Apenas o administrador principal (Owner) pode rotacionar o segredo de webhooks de auto-atualização do painel.',
        );
      }
      const res = await deps.webhooks.rotateSecret(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.git.webhook.rotate_secret',
        resource: 'git-webhook',
        target: res.webhook.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/host/git/webhooks/:id/trigger',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: WebhookIdParamSchema,
        response: { 200: DeployWebhookRunSchema },
      },
    },
    async (request) => {
      const overview = await deps.webhooks.getOverview();
      const targetWh = overview.webhooks.find((w) => w.id === request.params.id);
      if (targetWh?.postActionType === 'self_panel_update' && !request.actor?.isOwner) {
        throw new ForbiddenError('Apenas o administrador principal (Owner) pode disparar auto-atualização do painel.');
      }
      return deps.webhooks.triggerManual(request.params.id, request.actor!.email, request.ip);
    },
  );

  typed.delete(
    '/api/host/git/webhooks/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: WebhookIdParamSchema },
    },
    async (request) => {
      const overview = await deps.webhooks.getOverview();
      const existingWh = overview.webhooks.find((w) => w.id === request.params.id);
      if (existingWh?.postActionType === 'self_panel_update' && !request.actor?.isOwner) {
        throw new ForbiddenError(
          'Apenas o administrador principal (Owner) pode excluir webhooks de auto-atualização do painel.',
        );
      }
      await deps.webhooks.deleteWebhook(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.git.webhook.delete',
        resource: 'git-webhook',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );
}

/**
 * Receptor público de webhooks GitHub/GitLab/Genérico.
 * Montado fora do middleware de sessão/Origin com parser de corpo bruto (raw Buffer)
 * para validação criptográfica HMAC-SHA256 exata.
 */
export async function registerPublicWebhookRoutes(
  app: FastifyInstance,
  deps: { webhooks: DeployWebhooksService },
): Promise<void> {
  await app.register(async (webhookApp) => {
    webhookApp.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      (_req, body, done) => {
        const raw = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
        let parsed: unknown = {};
        if (raw.byteLength > 0) {
          try {
            parsed = JSON.parse(raw.toString('utf8'));
          } catch {
            done(new ValidationError('Payload JSON inválido no webhook.'));
            return;
          }
        }
        done(null, { rawBody: raw, parsed });
      },
    );

    webhookApp.post(
      '/api/webhooks/deploy/:id',
      {
        config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      },
      async (request, reply) => {
        const { id } = request.params as { id: string };
        const bodyWrapper = request.body as
          | { rawBody?: Buffer; parsed?: unknown }
          | undefined;
        const rawBody =
          bodyWrapper?.rawBody instanceof Buffer
            ? bodyWrapper.rawBody
            : Buffer.from(JSON.stringify(request.body ?? {}), 'utf8');
        const payload = bodyWrapper?.rawBody instanceof Buffer ? bodyWrapper.parsed : request.body;

        const result = await deps.webhooks.handleIncomingWebhook({
          id,
          rawBody,
          payload,
          headers: request.headers as Record<string, string | string[] | undefined>,
          ip: request.ip,
        });

        const code =
          result.status === 'failed'
            ? 500
            : result.status === 'busy'
              ? 409
              : result.status === 'skipped'
                ? 202
                : 200;
        return reply.status(code).send(result);
      },
    );
  });
}
