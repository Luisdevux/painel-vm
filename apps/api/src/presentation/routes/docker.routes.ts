import type { FastifyInstance } from 'fastify';
import {
  DockerContainerActionSchema,
  DockerCreateContainerBodySchema,
  DockerCreateNetworkBodySchema,
  DockerCreateVolumeBodySchema,
  DockerPruneBodySchema,
  DockerPullImageBodySchema,
  DockerRegistryLoginBodySchema,
  DockerSaveStackBodySchema,
  DockerStackActionSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { DockerComposeService } from '../../application/docker/docker-compose.service.js';
import type { DockerService } from '../../application/docker/docker.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export async function registerDockerRoutes(
  app: FastifyInstance,
  deps: {
    docker: DockerService;
    compose: DockerComposeService;
    audit: AuditService;
  },
): Promise<void> {
  app.get('/api/docker/overview', async () => {
    const stacks = await deps.compose.listStacks();
    return deps.docker.getOverview(stacks.length);
  });

  // Containers
  app.get('/api/docker/containers', async () => deps.docker.listContainers(true));

  app.post(
    '/api/docker/containers/create',
    { preHandler: requireSudoMiddleware },
    async (request, reply) => {
      const body = DockerCreateContainerBodySchema.parse(request.body);
      const created = await deps.docker.createContainer(body);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'docker.container.create',
        resource: 'docker-container',
        target: created.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { image: body.image, startNow: body.startNow },
      });
      return reply.status(201).send(created);
    },
  );

  app.get('/api/docker/containers/:id/inspect', async (request) => {
    const { id } = request.params as { id: string };
    return deps.docker.inspectContainer(id);
  });

  app.post(
    '/api/docker/containers/:id/:action',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { id, action } = request.params as { id: string; action: string };
      const validAction = DockerContainerActionSchema.parse(action);
      await deps.docker.containerAction(id, validAction);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: `docker.container.${validAction}`,
        resource: 'docker-container',
        target: id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  app.delete(
    '/api/docker/containers/:id',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { id } = request.params as { id: string };
      const q = request.query as { force?: string };
      await deps.docker.removeContainer(id, q.force === 'true' || q.force === '1');
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'docker.container.delete',
        resource: 'docker-container',
        target: id,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // Images
  app.get('/api/docker/images', async () => deps.docker.listImages());

  app.post('/api/docker/images/pull', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = DockerPullImageBodySchema.parse(request.body);
    const res = await deps.docker.pullImage(body.image);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.image.pull',
      resource: 'docker-image',
      target: res.image,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  app.delete('/api/docker/images/:id', { preHandler: requireSudoMiddleware }, async (request) => {
    const { id } = request.params as { id: string };
    const q = request.query as { force?: string };
    await deps.docker.removeImage(id, q.force === 'true' || q.force === '1');
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.image.delete',
      resource: 'docker-image',
      target: id,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return { ok: true };
  });

  // Volumes
  app.get('/api/docker/volumes', async () => deps.docker.listVolumes());

  app.post('/api/docker/volumes', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = DockerCreateVolumeBodySchema.parse(request.body);
    const created = await deps.docker.createVolume(body);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.volume.create',
      resource: 'docker-volume',
      target: created.name,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return created;
  });

  app.delete('/api/docker/volumes/:name', { preHandler: requireSudoMiddleware }, async (request) => {
    const { name } = request.params as { name: string };
    await deps.docker.removeVolume(name);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.volume.delete',
      resource: 'docker-volume',
      target: name,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return { ok: true };
  });

  // Networks
  app.get('/api/docker/networks', async () => deps.docker.listNetworks());

  app.post('/api/docker/networks', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = DockerCreateNetworkBodySchema.parse(request.body);
    const created = await deps.docker.createNetwork(body);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.network.create',
      resource: 'docker-network',
      target: created.name,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return created;
  });

  app.delete('/api/docker/networks/:id', { preHandler: requireSudoMiddleware }, async (request) => {
    const { id } = request.params as { id: string };
    await deps.docker.removeNetwork(id);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.network.delete',
      resource: 'docker-network',
      target: id,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return { ok: true };
  });

  // Prune
  app.post('/api/docker/prune', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = DockerPruneBodySchema.parse(request.body);
    const res = await deps.docker.prune(body.target);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.prune',
      resource: 'docker',
      target: body.target,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { reclaimedBytes: res.reclaimedBytes },
    });
    return res;
  });

  // Registries
  app.post(
    '/api/docker/registries/login',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const body = DockerRegistryLoginBodySchema.parse(request.body);
      const res = await deps.docker.registryLogin(body);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'docker.registry.login',
        resource: 'docker-registry',
        target: body.server,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { username: body.username },
      });
      return res;
    },
  );

  // Compose Stacks & Templates
  app.get('/api/docker/templates', async () => deps.compose.listTemplates());

  app.get('/api/docker/stacks', async () => deps.compose.listStacks());

  app.get(
    '/api/docker/stacks/:name/files',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { name } = request.params as { name: string };
      const files = await deps.compose.getStackFiles(name);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'docker.stack.files.read',
        resource: 'docker-stack',
        target: name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return files;
    },
  );

  app.post('/api/docker/stacks', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = DockerSaveStackBodySchema.parse(request.body);
    const saved = await deps.compose.saveStack(body);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'docker.stack.save',
      resource: 'docker-stack',
      target: saved.name,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return saved;
  });

  app.post(
    '/api/docker/stacks/:name/:action',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { name, action } = request.params as { name: string; action: string };
      const validAction = DockerStackActionSchema.parse(action);
      const res = await deps.compose.runAction(name, validAction);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: `docker.stack.${validAction}`,
        resource: 'docker-stack',
        target: name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  app.delete(
    '/api/docker/stacks/:name',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { name } = request.params as { name: string };
      await deps.compose.deleteStack(name);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'docker.stack.delete',
        resource: 'docker-stack',
        target: name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );
}
