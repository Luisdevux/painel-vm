import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ApplyYamlBodySchema,
  ApplyYamlResultSchema,
  CordonNodeBodySchema,
  CreateIngressBodySchema,
  CreateNamespaceBodySchema,
  CronJobSuspendBodySchema,
  K8sClusterInsightsSchema,
  K8sClusterOverviewSchema,
  K8sConfigMapSchema,
  K8sCreateKeyValueResourceBodySchema,
  K8sCreatePullSecretBodySchema,
  K8sEventSchema,
  K8sIngressSchema,
  K8sJobSchema,
  K8sNamespaceSummarySchema,
  K8sPodDescribeSchema,
  K8sPodSchema,
  K8sPvcSchema,
  K8sSecretRevealedSchema,
  K8sSecretSummarySchema,
  K8sServiceSchema,
  K8sStartPlanSchema,
  K8sStartRunSchema,
  K8sWorkloadKindSchema,
  K8sWorkloadRefSchema,
  K8sWorkloadRevisionSchema,
  K8sWorkloadSchema,
  K8sYamlDiffResponseSchema,
  K8sYamlQuerySchema,
  RollbackWorkloadBodySchema,
  ScaleWorkloadBodySchema,
  StartWorkloadBodySchema,
  UpdateWorkloadImageBodySchema,
  UpsertKeyValueBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { K8sClusterService } from '../../application/k8s/k8s-cluster.service.js';
import type { K8sConfigNetworkService } from '../../application/k8s/k8s-config-network.service.js';
import type { K8sDependencyService } from '../../application/k8s/k8s-dependency.service.js';
import type { K8sStartService } from '../../application/k8s/k8s-start.service.js';
import type { K8sWorkloadService } from '../../application/k8s/k8s-workload.service.js';
import type { K8sYamlService } from '../../application/k8s/k8s-yaml.service.js';
import { requireOwnerMiddleware, requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface K8sRoutesDeps {
  cluster: K8sClusterService;
  workloads: K8sWorkloadService;
  configNet: K8sConfigNetworkService;
  yaml: K8sYamlService;
  dependencies: K8sDependencyService;
  start: K8sStartService;
  audit: AuditService;
  repoRoot: string;
  kubeconfigPath: string;
}

export async function registerK8sRoutes(app: FastifyInstance, deps: K8sRoutesDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // --- CLUSTER, NAMESPACES & EVENTS ---
  typed.get(
    '/api/k8s/overview',
    { schema: { response: { 200: K8sClusterOverviewSchema } } },
    async () => deps.cluster.getOverview(),
  );

  typed.get(
    '/api/k8s/insights',
    { schema: { response: { 200: K8sClusterInsightsSchema } } },
    async () => deps.cluster.getClusterInsights(),
  );

  typed.post(
    '/api/k8s/nodes/:name/cordon',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ name: z.string().min(1).max(128) }),
        body: CordonNodeBodySchema,
      },
    },
    async (request) => {
      await deps.cluster.cordonNode(request.params.name, request.body.unschedulable);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: request.body.unschedulable ? 'k8s.node.cordon' : 'k8s.node.uncordon',
        resource: 'node',
        target: request.params.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  app.get(
    '/api/k8s/backup/sqlite',
    { preHandler: [requireOwnerMiddleware, requireSudoMiddleware] },
    async (request, reply) => {
      const { filePath, fileName } = await deps.cluster.createK3sDbBackupFile(deps.repoRoot);
      const cleanup = () => {
        void fsp.unlink(filePath).catch(() => undefined);
      };
      try {
        await deps.audit.record({
          actorEmail: request.actor!.email,
          action: 'k8s.backup.sqlite',
          resource: 'k3s-datastore',
          target: fileName,
          elevated: true,
          status: 'success',
          ip: request.ip,
        });
      } catch (err) {
        cleanup();
        throw err;
      }
      const stream = fs.createReadStream(filePath);
      stream.once('close', cleanup);
      stream.once('error', cleanup);
      reply.header('Content-Type', 'application/octet-stream');
      reply.header('Content-Disposition', `attachment; filename="${fileName}"`);
      return reply.send(stream);
    },
  );

  app.get(
    '/api/k8s/kubeconfig',
    { preHandler: [requireOwnerMiddleware, requireSudoMiddleware] },
    async (request, reply) => {
      const content = deps.cluster.readKubeconfigRaw(deps.kubeconfigPath);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.kubeconfig.download',
        resource: 'k3s-kubeconfig',
        target: 'kubeconfig.yaml',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      reply.header('Content-Type', 'application/yaml; charset=utf-8');
      reply.header('Content-Disposition', 'attachment; filename="kubeconfig.yaml"');
      return reply.send(content);
    },
  );

  typed.get(
    '/api/k8s/events',
    {
      schema: {
        querystring: z.object({
          ns: z.string().max(63).optional(),
          limit: z.coerce.number().int().min(10).max(300).default(100),
        }),
        response: { 200: z.array(K8sEventSchema) },
      },
    },
    async (request) => deps.cluster.listEvents(request.query.ns || undefined, request.query.limit),
  );

  typed.post(
    '/api/k8s/namespaces',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateNamespaceBodySchema,
        response: { 201: K8sNamespaceSummarySchema },
      },
    },
    async (request, reply) => {
      const created = await deps.cluster.createNamespace(request.body.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.namespace.create',
        resource: 'k8s-namespace',
        target: created.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/k8s/namespaces/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: z.object({ name: z.string().min(1).max(63) }) },
    },
    async (request) => {
      await deps.cluster.deleteNamespace(request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.namespace.delete',
        resource: 'k8s-namespace',
        target: request.params.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- WORKLOADS ---
  typed.get(
    '/api/k8s/workloads',
    {
      schema: {
        querystring: z.object({ ns: z.string().max(63).optional() }),
        response: { 200: z.array(K8sWorkloadSchema) },
      },
    },
    async (request) => deps.workloads.listWorkloads(request.query.ns || undefined),
  );

  const startTargetParams = z.object({
    kind: K8sWorkloadRefSchema.shape.kind,
    ns: z.string().min(1).max(63),
    name: z.string().min(1).max(253),
  });

  typed.get(
    '/api/k8s/workloads/:kind/:ns/:name/start-plan',
    { schema: { params: startTargetParams, response: { 200: K8sStartPlanSchema } } },
    async (request) => {
      const { kind, ns, name } = request.params;
      return deps.dependencies.plan({ kind, namespace: ns, name });
    },
  );

  typed.post(
    '/api/k8s/workloads/:kind/:ns/:name/start',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: startTargetParams,
        body: StartWorkloadBodySchema,
        response: { 200: K8sStartRunSchema },
      },
    },
    async (request) => {
      const { kind, ns, name } = request.params;
      const actorEmail = request.actor!.email;
      const ip = request.ip;
      return deps.start.start({ kind, namespace: ns, name }, request.body, (event) =>
        deps.audit.record({ ...event, actorEmail, ip, elevated: true }),
      );
    },
  );

  typed.get(
    '/api/k8s/start-runs/:id',
    { schema: { params: z.object({ id: z.string().uuid() }), response: { 200: K8sStartRunSchema } } },
    async (request) => deps.start.get(request.params.id),
  );

  typed.post(
    '/api/k8s/workloads/:kind/:ns/:name/scale',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({
          kind: K8sWorkloadKindSchema,
          ns: z.string().min(1).max(63),
          name: z.string().min(1).max(63),
        }),
        body: ScaleWorkloadBodySchema,
      },
    },
    async (request) => {
      const { kind, ns, name } = request.params;
      await deps.workloads.scaleWorkload(kind, ns, name, request.body.replicas);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.workload.scale',
        resource: kind,
        target: `${ns}/${name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { replicas: request.body.replicas },
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/k8s/workloads/:kind/:ns/:name/restart',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({
          kind: K8sWorkloadKindSchema,
          ns: z.string().min(1).max(63),
          name: z.string().min(1).max(63),
        }),
      },
    },
    async (request) => {
      const { kind, ns, name } = request.params;
      await deps.workloads.restartWorkload(kind, ns, name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.workload.restart',
        resource: kind,
        target: `${ns}/${name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/k8s/workloads/:kind/:ns/:name/image',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({
          kind: K8sWorkloadKindSchema,
          ns: z.string().min(1).max(63),
          name: z.string().min(1).max(63),
        }),
        body: UpdateWorkloadImageBodySchema,
      },
    },
    async (request) => {
      const { kind, ns, name } = request.params;
      await deps.workloads.updateImage(
        kind,
        ns,
        name,
        request.body.containerName,
        request.body.image,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.workload.image',
        resource: kind,
        target: `${ns}/${name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: request.body,
      });
      return { ok: true };
    },
  );

  typed.get(
    '/api/k8s/deployments/:ns/:name/revisions',
    {
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        response: { 200: z.array(K8sWorkloadRevisionSchema) },
      },
    },
    async (request) => deps.workloads.listDeploymentRevisions(request.params.ns, request.params.name),
  );

  typed.post(
    '/api/k8s/deployments/:ns/:name/rollback',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        body: RollbackWorkloadBodySchema,
      },
    },
    async (request) => {
      const res = await deps.workloads.rollbackDeployment(
        request.params.ns,
        request.params.name,
        request.body.revision,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.deployment.rollback',
        resource: 'deployment',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: res,
      });
      return res;
    },
  );

  typed.delete(
    '/api/k8s/workloads/:kind/:ns/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({
          kind: K8sWorkloadKindSchema,
          ns: z.string().min(1).max(63),
          name: z.string().min(1).max(63),
        }),
      },
    },
    async (request) => {
      const { kind, ns, name } = request.params;
      await deps.workloads.deleteWorkload(kind, ns, name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.workload.delete',
        resource: kind,
        target: `${ns}/${name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- JOBS & CRONJOBS ---
  typed.get(
    '/api/k8s/jobs',
    {
      schema: {
        querystring: z.object({ ns: z.string().max(63).optional() }),
        response: { 200: z.array(K8sJobSchema) },
      },
    },
    async (request) => deps.workloads.listJobs(request.query.ns || undefined),
  );

  typed.post(
    '/api/k8s/cronjobs/:ns/:name/trigger',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      const res = await deps.workloads.triggerCronJob(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.cronjob.trigger',
        resource: 'cronjob',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: res,
      });
      return res;
    },
  );

  typed.post(
    '/api/k8s/cronjobs/:ns/:name/suspend',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        body: CronJobSuspendBodySchema,
      },
    },
    async (request) => {
      await deps.workloads.toggleCronJobSuspend(
        request.params.ns,
        request.params.name,
        request.body.suspended,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.cronjob.suspend',
        resource: 'cronjob',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { suspended: request.body.suspended },
      });
      return { ok: true };
    },
  );

  typed.delete(
    '/api/k8s/jobs/:ns/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      await deps.workloads.deleteJob(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.job.delete',
        resource: 'job',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- PODS ---
  typed.get(
    '/api/k8s/pods',
    {
      schema: {
        querystring: z.object({ ns: z.string().max(63).optional() }),
        response: { 200: z.array(K8sPodSchema) },
      },
    },
    async (request) => deps.workloads.listPods(request.query.ns || undefined),
  );

  typed.get(
    '/api/k8s/pods/:ns/:name/describe',
    {
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        response: { 200: K8sPodDescribeSchema },
      },
    },
    async (request) => deps.workloads.describePod(request.params.ns, request.params.name),
  );

  typed.get(
    '/api/k8s/pods/:ns/:name/logs',
    {
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        querystring: z.object({
          container: z.string().max(63).optional(),
          tailLines: z.coerce.number().int().min(10).max(2000).default(200),
          timestamps: z
            .enum(['true', 'false'])
            .default('true')
            .transform((v) => v === 'true'),
          previous: z
            .enum(['true', 'false'])
            .default('false')
            .transform((v) => v === 'true'),
        }),
      },
    },
    async (request) => {
      const content = await deps.workloads.getPodLogs(
        request.params.ns,
        request.params.name,
        request.query.container || undefined,
        request.query.tailLines,
        request.query.timestamps,
        request.query.previous,
      );
      return { content };
    },
  );

  typed.delete(
    '/api/k8s/pods/:ns/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      await deps.workloads.deletePod(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.pod.delete',
        resource: 'pod',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- SERVICES & INGRESSES ---
  typed.get(
    '/api/k8s/services',
    {
      schema: {
        querystring: z.object({ ns: z.string().max(63).optional() }),
        response: { 200: z.array(K8sServiceSchema) },
      },
    },
    async (request) => deps.configNet.listServices(request.query.ns || undefined),
  );

  typed.delete(
    '/api/k8s/namespaces/:ns/services/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      await deps.configNet.deleteService(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.service.delete',
        resource: 'service',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.get(
    '/api/k8s/ingresses',
    {
      schema: {
        querystring: z.object({ ns: z.string().max(63).optional() }),
        response: { 200: z.array(K8sIngressSchema) },
      },
    },
    async (request) => deps.configNet.listIngresses(request.query.ns || undefined),
  );

  typed.post(
    '/api/k8s/namespaces/:ns/ingresses',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63) }),
        body: CreateIngressBodySchema,
        response: { 201: K8sIngressSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.configNet.createIngress(request.params.ns, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.ingress.create',
        resource: 'ingress',
        target: `${request.params.ns}/${created.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { host: request.body.host },
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/k8s/namespaces/:ns/ingresses/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      await deps.configNet.deleteIngress(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.ingress.delete',
        resource: 'ingress',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- CONFIGMAPS & SECRETS (MASCARADOS POR PADRÃO) ---
  typed.get(
    '/api/k8s/namespaces/:ns/configmaps',
    {
      schema: {
        params: z.object({ ns: z.string().min(1).max(63) }),
        response: { 200: z.array(K8sConfigMapSchema) },
      },
    },
    async (request) => deps.configNet.listConfigMaps(request.params.ns),
  );

  typed.post(
    '/api/k8s/namespaces/:ns/configmaps',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63) }),
        body: K8sCreateKeyValueResourceBodySchema,
        response: { 201: K8sConfigMapSchema },
      },
    },
    async (request, reply) => {
      const created = await deps.configNet.createConfigMap(request.params.ns, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.configmap.create',
        resource: 'configmap',
        target: `${request.params.ns}/${created.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/k8s/namespaces/:ns/configmaps/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      await deps.configNet.deleteConfigMap(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.configmap.delete',
        resource: 'configmap',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.put(
    '/api/k8s/namespaces/:ns/configmaps/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        body: UpsertKeyValueBodySchema,
      },
    },
    async (request) => {
      const res = await deps.configNet.updateConfigMap(
        request.params.ns,
        request.params.name,
        request.body.data,
        request.body.rolloutWorkloads,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.configmap.update',
        resource: 'configmap',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { keysCount: Object.keys(request.body.data).length, ...res },
      });
      return { ok: true, ...res };
    },
  );

  typed.get(
    '/api/k8s/namespaces/:ns/secrets',
    {
      schema: {
        params: z.object({ ns: z.string().min(1).max(63) }),
        response: { 200: z.array(K8sSecretSummarySchema) },
      },
    },
    async (request) => deps.configNet.listSecretsMasked(request.params.ns),
  );

  typed.post(
    '/api/k8s/namespaces/:ns/secrets',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63) }),
        body: K8sCreateKeyValueResourceBodySchema,
        response: { 201: K8sSecretSummarySchema },
      },
    },
    async (request, reply) => {
      const created = await deps.configNet.createSecret(request.params.ns, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.secret.create',
        resource: 'secret',
        target: `${request.params.ns}/${created.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(created);
    },
  );

  typed.post(
    '/api/k8s/namespaces/:ns/pull-secrets',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63) }),
        body: K8sCreatePullSecretBodySchema,
        response: { 201: K8sSecretSummarySchema },
      },
    },
    async (request, reply) => {
      const created = await deps.configNet.createImagePullSecret(request.params.ns, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.pullsecret.create',
        resource: 'secret',
        target: `${request.params.ns}/${created.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { server: request.body.server, username: request.body.username },
      });
      return reply.status(201).send(created);
    },
  );

  typed.delete(
    '/api/k8s/namespaces/:ns/secrets/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      await deps.configNet.deleteSecret(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.secret.delete',
        resource: 'secret',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/k8s/namespaces/:ns/secrets/:name/reveal',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        response: { 200: K8sSecretRevealedSchema },
      },
    },
    async (request) => {
      const revealed = await deps.configNet.revealSecret(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.secret.reveal',
        resource: 'secret',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return revealed;
    },
  );

  typed.put(
    '/api/k8s/namespaces/:ns/secrets/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
        body: UpsertKeyValueBodySchema,
      },
    },
    async (request) => {
      const res = await deps.configNet.updateSecret(
        request.params.ns,
        request.params.name,
        request.body.data,
        request.body.rolloutWorkloads,
      );
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.secret.update',
        resource: 'secret',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { keysCount: Object.keys(request.body.data).length, ...res },
      });
      return { ok: true, ...res };
    },
  );

  // --- PVCs & CONTAINERD IMAGES ---
  typed.get(
    '/api/k8s/pvcs',
    {
      schema: {
        querystring: z.object({ ns: z.string().max(63).optional() }),
        response: { 200: z.array(K8sPvcSchema) },
      },
    },
    async (request) => deps.configNet.listPvcs(request.query.ns || undefined),
  );

  typed.delete(
    '/api/k8s/namespaces/:ns/pvcs/:name',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ns: z.string().min(1).max(63), name: z.string().min(1).max(63) }),
      },
    },
    async (request) => {
      await deps.configNet.deletePvc(request.params.ns, request.params.name);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.pvc.delete',
        resource: 'pvc',
        target: `${request.params.ns}/${request.params.name}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.delete(
    '/api/k8s/images/:imageId',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: z.object({ imageId: z.string().min(12).max(80) }) },
    },
    async (request) => {
      await deps.configNet.removeContainerImage(request.params.imageId);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'k8s.image.delete',
        resource: 'containerd-image',
        target: request.params.imageId,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- YAML EDITOR & APPLY ---
  typed.get(
    '/api/k8s/yaml',
    {
      schema: { querystring: K8sYamlQuerySchema },
    },
    async (request) => {
      const content = await deps.yaml.getResourceYaml(request.query);
      return { yaml: content };
    },
  );

  typed.post(
    '/api/k8s/yaml/diff',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: z.object({ yaml: z.string().min(10).max(512 * 1024) }),
        response: { 200: K8sYamlDiffResponseSchema },
      },
    },
    async (request) => deps.yaml.diffYaml(request.body.yaml),
  );

  typed.post(
    '/api/k8s/yaml/apply',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: ApplyYamlBodySchema,
        response: { 200: ApplyYamlResultSchema },
      },
    },
    async (request) => {
      const result = await deps.yaml.applyYaml(request.body.yaml, request.body.dryRun);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: request.body.dryRun ? 'k8s.yaml.dryrun' : 'k8s.yaml.apply',
        resource: 'k8s-yaml',
        target: result.applied.map((a) => `${a.kind}/${a.name}`).join(', '),
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { count: result.applied.length, dryRun: request.body.dryRun },
      });
      return result;
    },
  );
}
