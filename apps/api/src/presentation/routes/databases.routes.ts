import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  DatabaseBackupToS3BodySchema,
  DatabaseInspectSchema,
  DatabaseInstanceSchema,
  DatabaseModelSchema,
  DatabaseQueryBodySchema,
  DatabaseQueryResultSchema,
  DatabaseSchemaResponseSchema,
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
    async (request) => deps.databases.inspectInstance(request.params.id),
  );

  typed.get(
    '/api/databases/instances/:id/schema',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ id: z.string().min(3).max(200) }),
        querystring: z.object({
          db: z.string().max(128).optional(),
          pattern: z.string().max(120).optional(),
          cursor: z.string().max(32).optional(),
        }),
        response: { 200: DatabaseSchemaResponseSchema },
      },
    },
    async (request) =>
      deps.databases.browseSchema(request.params.id, {
        database: request.query.db,
        pattern: request.query.pattern,
        cursor: request.query.cursor,
      }),
  );

  typed.get(
    '/api/databases/instances/:id/model',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ id: z.string().min(3).max(200) }),
        querystring: z.object({ db: z.string().min(1).max(128) }),
        response: { 200: DatabaseModelSchema },
      },
    },
    async (request) => deps.databases.describeModel(request.params.id, request.query.db),
  );

  typed.post(
    '/api/databases/instances/:id/query',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ id: z.string().min(3).max(200) }),
        body: DatabaseQueryBodySchema,
        response: { 200: DatabaseQueryResultSchema },
      },
    },
    async (request) => {
      const res = await deps.databases.runReadOnlyQuery(request.params.id, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'databases.query.readonly',
        resource: 'database',
        target: `${request.params.id}/${res.database}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { engine: res.engine, rowCount: res.rowCount, durationMs: res.durationMs },
      });
      return res;
    },
  );

  app.get(
    '/api/databases/instances/:id/dump',
    { preHandler: [requireSudoMiddleware] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const q = request.query as { db?: string };
      const dump = await deps.databases.createDump(id, q.db);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'databases.dump.download',
        resource: 'database',
        target: id,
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
      const res = await deps.databases.backupToS3(
        request.params.id,
        request.body.databaseName,
        request.body.encrypt,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'databases.dump.s3',
        resource: 'database',
        target: request.params.id,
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
          file.file.resume();
          throw new ValidationError('Arquivo de dump excede o limite de 150 MiB.');
        }
        chunks.push(buf);
      }
      const res = await deps.databases.restoreDump(id, Buffer.concat(chunks), q.db);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'databases.restore',
        resource: 'database',
        target: id,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { databaseName: q.db ?? 'all', sizeBytes: total },
      });
      return res;
    },
  );
}
