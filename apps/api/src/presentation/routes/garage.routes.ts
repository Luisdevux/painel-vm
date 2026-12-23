import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  BucketConnectionPublicSchema,
  GarageAliasBodySchema,
  GarageAliasParamsSchema,
  GarageBucketCreateSchema,
  GarageBucketParamsSchema,
  GarageConnectBodySchema,
  GarageKeyCreateSchema,
  GarageKeyParamsSchema,
  GarageKeySecretSchema,
  GarageKeyUpdateSchema,
  GarageOverviewSchema,
  GaragePermissionsBodySchema,
  GaragePublishBodySchema,
  GaragePublishResultSchema,
  GarageQuotasBodySchema,
  GarageRemoteServerParamsSchema,
  GarageServerInputSchema,
  GarageServerParamsSchema,
  GarageServerSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { GarageServersService } from '../../application/storage/garage-servers.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export async function registerGarageRoutes(
  app: FastifyInstance,
  deps: { garage: GarageServersService; audit: AuditService },
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const preHandler = [requireSudoMiddleware];

  const record = (
    request: Pick<FastifyRequest, 'actor' | 'ip'> & { params: unknown },
    action: string,
    target: string,
  ) =>
    deps.audit.record({
      actorEmail: request.actor!.email,
      action: `garage.${action}`,
      resource: 'garage',
      target,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { server: (request.params as { serverId?: string }).serverId ?? null },
    });

  const garage = (request: { params: { serverId: string } }) =>
    deps.garage.get(request.params.serverId);

  typed.get(
    '/api/garage/servers',
    { schema: { response: { 200: z.array(GarageServerSchema) } } },
    async () => deps.garage.list(),
  );

  typed.post(
    '/api/garage/servers',
    {
      preHandler,
      schema: { body: GarageServerInputSchema, response: { 200: GarageServerSchema } },
    },
    async (request) => {
      const server = await deps.garage.save(request.body);
      await record(request, 'server.create', `${server.name} ${server.adminUrl}`);
      return server;
    },
  );

  typed.put(
    '/api/garage/servers/:serverId',
    {
      preHandler,
      schema: {
        params: GarageRemoteServerParamsSchema,
        body: GarageServerInputSchema,
        response: { 200: GarageServerSchema },
      },
    },
    async (request) => {
      const server = await deps.garage.save(request.body, request.params.serverId);
      await record(request, 'server.update', `${server.name} ${server.adminUrl}`);
      return server;
    },
  );

  typed.delete(
    '/api/garage/servers/:serverId',
    { preHandler, schema: { params: GarageRemoteServerParamsSchema } },
    async (request) => {
      const name = await deps.garage.remove(request.params.serverId);
      await record(request, 'server.delete', name);
      return { ok: true };
    },
  );

  typed.get(
    '/api/garage/servers/:serverId/overview',
    { schema: { params: GarageServerParamsSchema, response: { 200: GarageOverviewSchema } } },
    async (request) => (await garage(request)).overview(),
  );

  typed.post(
    '/api/garage/servers/:serverId/buckets',
    { preHandler, schema: { params: GarageServerParamsSchema, body: GarageBucketCreateSchema } },
    async (request) => {
      const result = await (await garage(request)).createBucket(request.body.name);
      await record(request, 'bucket.create', request.body.name);
      return result;
    },
  );

  typed.delete(
    '/api/garage/servers/:serverId/buckets/:id',
    { preHandler, schema: { params: GarageBucketParamsSchema } },
    async (request) => {
      const name = await (await garage(request)).deleteBucket(request.params.id);
      await record(request, 'bucket.delete', name);
      return { ok: true };
    },
  );

  typed.put(
    '/api/garage/servers/:serverId/buckets/:id/quotas',
    { preHandler, schema: { params: GarageBucketParamsSchema, body: GarageQuotasBodySchema } },
    async (request) => {
      await (await garage(request)).setQuotas(request.params.id, request.body);
      await record(request, 'bucket.quotas', request.params.id);
      return { ok: true };
    },
  );

  typed.post(
    '/api/garage/servers/:serverId/buckets/:id/aliases',
    { preHandler, schema: { params: GarageBucketParamsSchema, body: GarageAliasBodySchema } },
    async (request) => {
      await (await garage(request)).addAlias(request.params.id, request.body.alias);
      await record(request, 'bucket.alias.add', `${request.params.id} ${request.body.alias}`);
      return { ok: true };
    },
  );

  typed.delete(
    '/api/garage/servers/:serverId/buckets/:id/aliases/:alias',
    { preHandler, schema: { params: GarageAliasParamsSchema } },
    async (request) => {
      await (await garage(request)).removeAlias(request.params.id, request.params.alias);
      await record(request, 'bucket.alias.remove', `${request.params.id} ${request.params.alias}`);
      return { ok: true };
    },
  );

  typed.put(
    '/api/garage/servers/:serverId/buckets/:id/permissions',
    { preHandler, schema: { params: GarageBucketParamsSchema, body: GaragePermissionsBodySchema } },
    async (request) => {
      const { accessKeyId, read, write, owner } = request.body;
      await (await garage(request)).setPermissions(request.params.id, request.body);
      await record(
        request,
        'bucket.permissions',
        `${request.params.id} ${accessKeyId} read=${read} write=${write} owner=${owner}`,
      );
      return { ok: true };
    },
  );

  typed.post(
    '/api/garage/servers/:serverId/buckets/:id/connect',
    {
      preHandler,
      schema: {
        params: GarageBucketParamsSchema,
        body: GarageConnectBodySchema,
        response: { 200: BucketConnectionPublicSchema },
      },
    },
    async (request) => {
      const conn = await (await garage(request)).connectToPanel(
        request.params.id,
        request.body.readOnly,
      );
      await record(request, 'bucket.connect', conn.bucket);
      return conn;
    },
  );

  typed.post(
    '/api/garage/servers/:serverId/buckets/:id/publish',
    {
      preHandler,
      schema: {
        params: GarageBucketParamsSchema,
        body: GaragePublishBodySchema,
        response: { 200: GaragePublishResultSchema },
      },
    },
    async (request) => {
      const result = await (await garage(request)).publish(
        request.params.id,
        request.body.subdomain,
      );
      await record(request, 'bucket.publish', `${request.params.id} ${result.url}`);
      return result;
    },
  );

  typed.post(
    '/api/garage/servers/:serverId/buckets/:id/unpublish',
    { preHandler, schema: { params: GarageBucketParamsSchema } },
    async (request) => {
      const name = await (await garage(request)).unpublish(request.params.id);
      await record(request, 'bucket.unpublish', name);
      return { ok: true };
    },
  );

  typed.post(
    '/api/garage/servers/:serverId/keys',
    {
      preHandler,
      schema: {
        params: GarageServerParamsSchema,
        body: GarageKeyCreateSchema,
        response: { 200: GarageKeySecretSchema },
      },
    },
    async (request, reply) => {
      const key = await (await garage(request)).createKey(
        request.body.name,
        request.body.canCreateBuckets,
      );
      await record(request, 'key.create', `${key.name} (${key.accessKeyId})`);
      reply.header('Cache-Control', 'no-store');
      return key;
    },
  );

  typed.post(
    '/api/garage/servers/:serverId/keys/:id/reveal',
    {
      preHandler,
      schema: { params: GarageKeyParamsSchema, response: { 200: GarageKeySecretSchema } },
    },
    async (request, reply) => {
      const key = await (await garage(request)).revealSecret(request.params.id);
      await record(request, 'key.reveal', `${key.name} (${key.accessKeyId})`);
      reply.header('Cache-Control', 'no-store');
      return key;
    },
  );

  typed.put(
    '/api/garage/servers/:serverId/keys/:id',
    { preHandler, schema: { params: GarageKeyParamsSchema, body: GarageKeyUpdateSchema } },
    async (request) => {
      await (await garage(request)).updateKey(request.params.id, request.body);
      await record(request, 'key.update', `${request.body.name} (${request.params.id})`);
      return { ok: true };
    },
  );

  typed.delete(
    '/api/garage/servers/:serverId/keys/:id',
    { preHandler, schema: { params: GarageKeyParamsSchema } },
    async (request) => {
      await (await garage(request)).deleteKey(request.params.id);
      await record(request, 'key.delete', request.params.id);
      return { ok: true };
    },
  );
}
