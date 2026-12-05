import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  CheckoutGitBranchBodySchema,
  CloneGitRepoBodySchema,
  CommandOutputResponseSchema,
  GitRepoDetailsResponseSchema,
  GitRepoSummarySchema,
  SelfUpdateRollbackBodySchema,
  SelfUpdateStatusResponseSchema,
  SelfUpdateTriggerResponseSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import { sanitizeGitRemoteUrl, type GitReposService } from '../../application/host/git-repos.service.js';
import { requireOwnerMiddleware, requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface GitRoutesDeps {
  gitRepos: GitReposService;
  audit: AuditService;
}

const RepoParamSchema = z.object({ name: z.string().min(1).max(120) });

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
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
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
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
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
}
