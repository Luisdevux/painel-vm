import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  S3AccountBucketCreateSchema,
  S3AccountBucketParamsSchema,
  S3AccountBucketSchema,
  S3AccountInputSchema,
  S3AccountParamsSchema,
  S3AccountSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { S3AccountsService } from '../../application/storage/s3-accounts.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export async function registerS3AccountsRoutes(
  app: FastifyInstance,
  deps: { accounts: S3AccountsService; audit: AuditService },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const preHandler = [requireSudoMiddleware];

  const record = (
    request: Pick<FastifyRequest, 'actor' | 'ip'>,
    action: string,
    target: string,
  ) =>
    deps.audit.record({
      actorEmail: request.actor!.email,
      action: `s3-account.${action}`,
      resource: 's3-account',
      target,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });

  typed.get(
    '/api/s3-accounts',
    { schema: { response: { 200: z.array(S3AccountSchema) } } },
    async () => deps.accounts.list(),
  );

  typed.post(
    '/api/s3-accounts',
    { preHandler, schema: { body: S3AccountInputSchema, response: { 200: S3AccountSchema } } },
    async (request) => {
      const account = await deps.accounts.save(request.body);
      await record(request, 'create', `${account.provider}:${account.name} ${account.endpoint}`);
      return account;
    },
  );

  typed.put(
    '/api/s3-accounts/:id',
    {
      preHandler,
      schema: {
        params: S3AccountParamsSchema,
        body: S3AccountInputSchema,
        response: { 200: S3AccountSchema },
      },
    },
    async (request) => {
      const account = await deps.accounts.save(request.body, request.params.id);
      await record(request, 'update', `${account.provider}:${account.name} ${account.endpoint}`);
      return account;
    },
  );

  typed.delete(
    '/api/s3-accounts/:id',
    { preHandler, schema: { params: S3AccountParamsSchema } },
    async (request) => {
      await record(request, 'delete', await deps.accounts.remove(request.params.id));
      return { ok: true };
    },
  );

  typed.get(
    '/api/s3-accounts/:id/buckets',
    { schema: { params: S3AccountParamsSchema, response: { 200: z.array(S3AccountBucketSchema) } } },
    async (request) => deps.accounts.listBuckets(request.params.id),
  );

  typed.post(
    '/api/s3-accounts/:id/buckets',
    { preHandler, schema: { params: S3AccountParamsSchema, body: S3AccountBucketCreateSchema } },
    async (request) => {
      const result = await deps.accounts.createBucket(request.params.id, request.body.name);
      await record(request, 'bucket.create', `${request.params.id} ${request.body.name}`);
      return result;
    },
  );

  typed.delete(
    '/api/s3-accounts/:id/buckets/:bucket',
    { preHandler, schema: { params: S3AccountBucketParamsSchema } },
    async (request) => {
      await deps.accounts.deleteBucket(request.params.id, request.params.bucket);
      await record(request, 'bucket.delete', `${request.params.id} ${request.params.bucket}`);
      return { ok: true };
    },
  );

  typed.post(
    '/api/s3-accounts/:id/buckets/:bucket/open',
    {
      preHandler,
      schema: {
        params: S3AccountBucketParamsSchema,
        response: { 200: z.object({ connectionId: z.string() }) },
      },
    },
    async (request) => {
      const result = await deps.accounts.openBucket(request.params.id, request.params.bucket);
      await record(request, 'bucket.open', `${request.params.id} ${request.params.bucket}`);
      return result;
    },
  );
}
