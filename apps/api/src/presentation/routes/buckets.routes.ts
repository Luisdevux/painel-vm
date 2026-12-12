import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  BucketConnectionInputSchema,
  BucketConnectionPublicSchema,
  BucketDeleteBatchBodySchema,
  BucketListObjectsResponseSchema,
  BucketMkdirBodySchema,
  BucketObjectMetadataSchema,
  BucketPresignBodySchema,
  BucketPresignResponseSchema,
  BucketRenameBodySchema,
  BucketTestConnectionInputSchema,
  BucketTestConnectionResultSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { BucketsService } from '../../application/storage/buckets.service.js';
import { ValidationError } from '../../domain/errors/app-error.js';
import { buildContentDisposition } from '../../domain/policies/file-archive-policy.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

const ConnIdParamsSchema = z.object({
  id: z.string().min(1).max(64),
});

export async function registerBucketsRoutes(
  app: FastifyInstance,
  deps: { buckets: BucketsService; audit: AuditService },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // --- Conexões S3 / Garage ---

  typed.get(
    '/api/buckets/connections',
    { schema: { response: { 200: z.array(BucketConnectionPublicSchema) } } },
    async () => deps.buckets.listConnections(),
  );

  typed.post(
    '/api/buckets/connections',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: BucketConnectionInputSchema,
        response: { 200: BucketConnectionPublicSchema },
      },
    },
    async (request) => {
      const saved = await deps.buckets.upsertConnection(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: request.body.id ? 'buckets.connection.update' : 'buckets.connection.create',
        resource: 'bucket-connection',
        target: `${saved.provider}:${saved.bucket} (${saved.name})`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return saved;
    },
  );

  typed.delete(
    '/api/buckets/connections/:id',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: ConnIdParamsSchema },
    },
    async (request) => {
      await deps.buckets.deleteConnection(request.params.id);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.connection.delete',
        resource: 'bucket-connection',
        target: request.params.id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/buckets/connections/test',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: BucketTestConnectionInputSchema,
        response: { 200: BucketTestConnectionResultSchema },
      },
    },
    async (request) => {
      const result = await deps.buckets.testConnection(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.connection.test',
        resource: 'bucket-connection',
        target: `${request.body.provider}:${request.body.bucket || request.body.endpoint}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return result;
    },
  );

  // --- Navegação e Leitura de Objetos ---

  typed.get(
    '/api/buckets/:id/objects',
    {
      schema: {
        params: ConnIdParamsSchema,
        querystring: z.object({
          prefix: z.string().max(500).optional(),
          continuationToken: z.string().max(1024).optional(),
          maxKeys: z.coerce.number().int().min(10).max(1000).optional(),
        }),
        response: { 200: BucketListObjectsResponseSchema },
      },
    },
    async (request) =>
      deps.buckets.listObjects(request.params.id, {
        prefix: request.query.prefix,
        continuationToken: request.query.continuationToken,
        maxKeys: request.query.maxKeys,
      }),
  );

  typed.get(
    '/api/buckets/:id/head',
    {
      schema: {
        params: ConnIdParamsSchema,
        querystring: z.object({ key: z.string().min(1).max(1024) }),
        response: { 200: BucketObjectMetadataSchema },
      },
    },
    async (request) => deps.buckets.headObject(request.params.id, request.query.key),
  );

  app.get('/api/buckets/:id/download', { preHandler: [requireSudoMiddleware] }, async (request, reply) => {
    const { id } = ConnIdParamsSchema.parse(request.params);
    const q = request.query as { key?: string };
    if (!q.key?.trim()) {
      throw new ValidationError('Parâmetro key obrigatório.');
    }
    const dl = await deps.buckets.downloadObject(id, q.key);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'buckets.object.download',
      resource: 'bucket',
      target: `${id}/${q.key}`,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    reply
      .header('Content-Type', dl.contentType || 'application/octet-stream')
      .header('Content-Disposition', buildContentDisposition(dl.fileName))
      .header('Content-Length', String(dl.sizeBytes))
      .header('X-Content-Type-Options', 'nosniff');
    return reply.send(dl.buffer);
  });

  app.get('/api/buckets/:id/preview', async (request, reply) => {
    const { id } = ConnIdParamsSchema.parse(request.params);
    const q = request.query as { key?: string };
    if (!q.key?.trim()) {
      throw new ValidationError('Parâmetro key obrigatório.');
    }
    const preview = await deps.buckets.previewObject(id, q.key, {
      sudoActive: Boolean(request.actor?.sudoActive),
    });
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'buckets.object.preview',
      resource: 'bucket',
      target: `${id}/${q.key}`,
      elevated: false,
      status: 'success',
      ip: request.ip,
    });
    reply
      .header('Content-Type', preview.contentType)
      .header(
        'Content-Disposition',
        `inline; filename="${preview.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      )
      .header('Content-Length', String(preview.sizeBytes))
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'SAMEORIGIN');
    if (preview.isSvg) {
      reply.header('Content-Security-Policy', "sandbox; frame-ancestors 'self'");
    } else {
      reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'");
    }
    return reply.send(preview.buffer);
  });

  typed.post(
    '/api/buckets/:id/presign',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: ConnIdParamsSchema,
        body: BucketPresignBodySchema,
        response: { 200: BucketPresignResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.buckets.presignObject(
        request.params.id,
        request.body.key,
        request.body.expiresInSeconds,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.object.presign',
        resource: 'bucket-object',
        target: `${request.params.id}:${request.body.key}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { expiresInSeconds: request.body.expiresInSeconds },
      });
      return res;
    },
  );

  // --- Mutações Protegidas por PIN Sudo ---

  app.post(
    '/api/buckets/:id/upload',
    { preHandler: [requireSudoMiddleware] },
    async (request) => {
      const { id } = ConnIdParamsSchema.parse(request.params);
      const q = request.query as { prefix?: string };
      const part = await request.file();
      if (!part) {
        throw new ValidationError('Nenhum arquivo enviado no corpo multipart.');
      }
      let saved: { key: string; sizeBytes: number; contentType: string };
      try {
        saved = await deps.buckets.uploadObject(
          id,
          q.prefix,
          part.filename,
          part.file,
          part.mimetype,
        );
      } catch (err) {
        part.file.resume();
        throw err;
      }
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.object.upload',
        resource: 'bucket-object',
        target: `${id}:${saved.key}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { sizeBytes: saved.sizeBytes, contentType: saved.contentType },
      });
      return saved;
    },
  );

  typed.post(
    '/api/buckets/:id/mkdir',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: ConnIdParamsSchema,
        body: BucketMkdirBodySchema,
      },
    },
    async (request) => {
      const res = await deps.buckets.createFolder(request.params.id, request.body.prefix);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.folder.create',
        resource: 'bucket-object',
        target: `${request.params.id}:${res.prefix}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/buckets/:id/rename',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: ConnIdParamsSchema,
        body: BucketRenameBodySchema,
      },
    },
    async (request) => {
      const res = await deps.buckets.renameObject(
        request.params.id,
        request.body.fromKey,
        request.body.toKey,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.object.rename',
        resource: 'bucket-object',
        target: `${res.fromKey} -> ${res.toKey}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.delete(
    '/api/buckets/:id/objects',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: ConnIdParamsSchema,
        querystring: z.object({ key: z.string().min(1).max(1024) }),
      },
    },
    async (request) => {
      await deps.buckets.deleteObject(request.params.id, request.query.key);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.object.delete',
        resource: 'bucket-object',
        target: `${request.params.id}:${request.query.key}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/buckets/:id/objects/delete-batch',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: ConnIdParamsSchema,
        body: BucketDeleteBatchBodySchema,
      },
    },
    async (request) => {
      const res = await deps.buckets.deleteObjectsBatch(request.params.id, request.body.keys);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'buckets.object.delete-batch',
        resource: 'bucket-object',
        target: `${request.params.id}: ${res.deleted}/${request.body.keys.length} objeto(s)`,
        elevated: true,
        status: res.errors.length === 0 ? 'success' : 'error',
        ip: request.ip,
        metadata: { deleted: res.deleted, errors: res.errors.slice(0, 5) },
      });
      return res;
    },
  );
}
