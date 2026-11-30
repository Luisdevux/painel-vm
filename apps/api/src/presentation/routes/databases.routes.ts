import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  DatabaseBackupToS3BodySchema,
  DatabaseInspectSchema,
  DatabaseInstanceSchema,
} from '@vmcontrol/shared';
import type { DatabaseService } from '../../application/apps/database.service.js';
import type { AuditService } from '../../application/audit/audit.service.js';
import { ValidationError } from '../../domain/errors/app-error.js';
import { buildContentDisposition } from '../../domain/policies/file-archive-policy.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export async function registerDatabasesRoutes(
  app: FastifyInstance,
  deps: { databases: DatabaseService; audit: AuditService },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  typed.get(
    '/api/databases/instances',
    { schema: { response: { 200: z.array(DatabaseInstanceSchema) } } },
    async () => deps.databases.listInstances(),
  );

  typed.get(
    '/api/databases/instances/:id/inspect',
    {
      schema: {
        params: z.object({ id: z.string().min(3).max(200) }),
        response: { 200: DatabaseInspectSchema },
      },
    },
    async (request) => deps.databases.inspectInstance(decodeURIComponent(request.params.id)),
  );

  app.get(
    '/api/databases/instances/:id/dump',
    { preHandler: [requireSudoMiddleware] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const q = request.query as { db?: string };
      const decodedId = decodeURIComponent(id);
      const dump = await deps.databases.createDump(decodedId, q.db);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'databases.dump.download',
        resource: 'database',
        target: decodedId,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { databaseName: q.db ?? 'all', sizeBytes: dump.buffer.byteLength },
      });
      reply.header('Content-Type', dump.contentType);
      reply.header('Content-Disposition', buildContentDisposition(dump.fileName));
      return reply.send(dump.buffer);
    },
  );

  typed.post(
    '/api/databases/instances/:id/backup-s3',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ id: z.string().min(3).max(200) }),
        body: DatabaseBackupToS3BodySchema,
      },
    },
    async (request) => {
      const decodedId = decodeURIComponent(request.params.id);
      const res = await deps.databases.backupToS3(decodedId, request.body.databaseName);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'databases.dump.s3',
        resource: 'database',
        target: decodedId,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: res,
      });
      return res;
    },
  );

  app.post(
    '/api/databases/instances/:id/restore',
    { preHandler: [requireSudoMiddleware] },
    async (request) => {
      const { id } = request.params as { id: string };
      const q = request.query as { db?: string };
      const decodedId = decodeURIComponent(id);
      const file = await request.file();
      if (!file) {
        throw new ValidationError('Envie o arquivo de dump no campo multipart.');
      }
      const chunks: Buffer[] = [];
      let total = 0;
      const maxSize = 150 * 1024 * 1024;
      for await (const chunk of file.file) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.byteLength;
        if (total > maxSize) {
          throw new ValidationError('Arquivo de dump excede o limite de 150 MiB.');
        }
        chunks.push(buf);
      }
      const res = await deps.databases.restoreDump(decodedId, Buffer.concat(chunks), q.db);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'databases.restore',
        resource: 'database',
        target: decodedId,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { databaseName: q.db ?? 'all', sizeBytes: total },
      });
      return res;
    },
  );
}
