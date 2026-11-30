import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  BackupPolicySchema,
  BackupRunSchema,
  BackupS3ConfigInputSchema,
  BackupS3ConfigPublicSchema,
  BackupsOverviewSchema,
  RemoteBackupObjectSchema,
  RestoreBackupBodySchema,
  UpsertBackupPolicyBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { BackupService } from '../../application/backups/backup.service.js';
import { buildContentDisposition } from '../../domain/policies/file-archive-policy.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export async function registerBackupsRoutes(
  app: FastifyInstance,
  deps: { backups: BackupService; audit: AuditService },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/backups/overview',
    { schema: { response: { 200: BackupsOverviewSchema } } },
    async () => deps.backups.getOverview(),
  );

  typed.put(
    '/api/backups/s3',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: BackupS3ConfigInputSchema,
        response: { 200: BackupS3ConfigPublicSchema },
      },
    },
    async (request) => {
      const saved = await deps.backups.saveS3Config(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.s3.save',
        resource: 'backups-s3',
        target: `${saved.provider}:${saved.bucket}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return saved;
    },
  );

  typed.post(
    '/api/backups/s3/test',
    { preHandler: [requireSudoMiddleware] },
    async (request) => {
      const res = await deps.backups.testS3Connection();
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.s3.test',
        resource: 'backups-s3',
        target: 'connection-test',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/backups/policies',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: UpsertBackupPolicyBodySchema,
        response: { 200: BackupPolicySchema },
      },
    },
    async (request) => {
      const saved = await deps.backups.upsertPolicy(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.policy.save',
        resource: 'backup-policy',
        target: saved.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return saved;
    },
  );

  typed.delete(
    '/api/backups/policies/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: z.object({ id: z.string().min(1).max(64) }) },
    },
    async (request) => {
      await deps.backups.deletePolicy(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.policy.delete',
        resource: 'backup-policy',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/backups/policies/:id/run',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ id: z.string().min(1).max(64) }),
        response: { 200: BackupRunSchema },
      },
    },
    async (request) => {
      const run = await deps.backups.runPolicy(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.policy.run',
        resource: 'backup-policy',
        target: run.policyName,
        elevated: true,
        status: run.status === 'success' ? 'success' : 'error',
        ip: request.ip,
        metadata: { objectKey: run.objectKey, sizeBytes: run.sizeBytes },
      });
      return run;
    },
  );

  typed.get(
    '/api/backups/remote',
    { schema: { response: { 200: z.array(RemoteBackupObjectSchema) } } },
    async () => deps.backups.listRemoteObjects(),
  );

  app.get(
    '/api/backups/remote/download',
    { preHandler: [requireSudoMiddleware] },
    async (request, reply) => {
      const q = request.query as { key?: string };
      if (!q.key?.trim()) {
        return reply.status(400).send({ code: 'VALIDATION_ERROR', message: 'Parâmetro key obrigatório.' });
      }
      const { buffer, fileName } = await deps.backups.downloadRemoteObject(q.key.trim());
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.remote.download',
        resource: 'backup-object',
        target: q.key.trim(),
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      reply.header('Content-Type', 'application/octet-stream');
      reply.header('Content-Disposition', buildContentDisposition(fileName));
      return reply.send(buffer);
    },
  );

  typed.delete(
    '/api/backups/remote',
    {
      preHandler: [requireSudoMiddleware],
      schema: { querystring: z.object({ key: z.string().min(1).max(500) }) },
    },
    async (request) => {
      await deps.backups.deleteRemoteObject(request.query.key);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.remote.delete',
        resource: 'backup-object',
        target: request.query.key,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/backups/restore',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: RestoreBackupBodySchema },
    },
    async (request) => {
      const res = await deps.backups.restoreRemoteArchive(
        request.body.objectKey,
        request.body.targetRelativeDir,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'backups.remote.restore',
        resource: 'backup-object',
        target: request.body.objectKey,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: res,
      });
      return { ok: true, ...res };
    },
  );
}
