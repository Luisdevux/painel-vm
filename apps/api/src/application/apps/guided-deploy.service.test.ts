import { describe, expect, it, vi } from 'vitest';
import { LaunchAppRequestSchema } from '@vmcontrol/shared';
import { AppCatalogService } from './app-catalog.service.js';
import { GuidedDeployService } from './guided-deploy.service.js';

function createMockDeps() {
  const catalog = new AppCatalogService();
  const k8sProvider = {
    isAvailable: vi.fn(() => true),
    requireClients: vi.fn(() => ({
      apps: {
        listDeploymentForAllNamespaces: vi.fn(async () => ({ items: [] })),
        readNamespacedDeployment: vi.fn(async () => ({
          metadata: {
            name: 'meu-n8n',
            namespace: 'apps',
            annotations: { 'vmcontrol.io/public-url': 'https://n8n.exemplo.com' },
          },
        })),
        deleteNamespacedDeployment: vi.fn(async () => undefined),
      },
      core: {
        deleteNamespacedService: vi.fn(async () => undefined),
        deleteNamespacedSecret: vi.fn(async () => undefined),
        deleteNamespacedPersistentVolumeClaim: vi.fn(async () => undefined),
      },
      networking: {
        deleteNamespacedIngress: vi.fn(async () => undefined),
      },
    })),
  };
  const k8sCluster = {
    getOverview: vi.fn(async () => ({
      connected: true,
      namespaces: [{ name: 'default', isSystem: false }],
    })),
    createNamespace: vi.fn(async (name: string) => ({ name })),
  };
  const k8sYaml = {
    applyYaml: vi.fn(async () => ({
      dryRun: false,
      applied: [
        { apiVersion: 'v1', kind: 'Secret', namespace: 'apps', name: 'meu-n8n-secret', action: 'created' },
        { apiVersion: 'apps/v1', kind: 'Deployment', namespace: 'apps', name: 'meu-n8n', action: 'created' },
      ],
    })),
  };
  const dockerService = {
    getOverview: vi.fn(async () => ({ available: false })),
    listContainers: vi.fn(async () => []),
    inspectContainer: vi.fn(),
  };
  const dockerCompose = {
    listStacks: vi.fn(async () => []),
    saveStack: vi.fn(async () => ({})),
    runAction: vi.fn(async () => ({ ok: true, output: 'ok' })),
    deleteStack: vi.fn(async () => undefined),
  };
  const cloudflareMonitor = {
    getStatus: vi.fn(async () => ({ mode: 'k3s' })),
  };
  const cloudflareApi = {
    getPublicConfig: vi.fn(async () => ({ configured: true, zoneName: 'exemplo.com' })),
    publishAppRoute: vi.fn(async () => ({
      routes: [],
      dnsCreated: true,
      dnsMessage: 'CNAME proxied criado',
    })),
    unpublishAppRoute: vi.fn(async () => ({
      routeRemoved: true,
      dnsDeleted: true,
      message: 'Rota removida',
    })),
  };
  const healthChecks = {
    listWithStatus: vi.fn(async () => ({ targets: [] })),
    createTarget: vi.fn(async () => ({ id: 'hc-1' })),
  };

  return {
    catalog,
    k8sProvider,
    k8sCluster,
    k8sYaml,
    dockerService,
    dockerCompose,
    cloudflareMonitor,
    cloudflareApi,
    healthChecks,
  };
}

describe('GuidedDeployService', () => {
  it('gera preview K3s com Secret mascarado, PVC, probes, Service e Ingress Traefik', async () => {
    const deps = createMockDeps();
    const svc = new GuidedDeployService(deps as never);

    const req = LaunchAppRequestSchema.parse({
      runtime: 'k3s',
      templateId: 'n8n',
      name: 'meu-n8n',
      namespace: 'apps',
      image: 'n8nio/n8n:latest',
      port: 5678,
      enableStorage: true,
      storageSize: '2Gi',
      mountPath: '/home/node/.n8n',
      exposePublic: true,
      publicHostname: 'n8n.exemplo.com',
    });

    const preview = await svc.preview(req);
    expect(preview.runtime).toBe('k3s');
    expect(preview.files).toHaveLength(1);
    const yaml = preview.files[0]!.content;
    expect(yaml).toContain('kind: Secret');
    expect(yaml).toContain('***OCULTO-NO-PREVIEW***');
    expect(yaml).toContain('kind: PersistentVolumeClaim');
    expect(yaml).toContain('kind: Deployment');
    expect(yaml).toContain('readinessProbe');
    expect(yaml).toContain('kind: Service');
    expect(yaml).toContain('kind: Ingress');
    expect(yaml).toContain('ingressClassName: traefik');
    expect(yaml).toContain('n8n.exemplo.com');
  });

  it('suporta ingressClass selecionável (nginx / direct) e healthCheckPath HTTP na aplicação personalizada', async () => {
    const deps = createMockDeps();
    const svc = new GuidedDeployService(deps as never);

    const nginxReq = LaunchAppRequestSchema.parse({
      runtime: 'k3s',
      templateId: 'custom',
      name: 'minha-api',
      namespace: 'apps',
      image: 'usuario/minha-api:latest',
      port: 5040,
      healthCheckPath: '/health',
      ingressClass: 'nginx',
      exposePublic: true,
      publicHostname: 'api.exemplo.com',
    });
    const nginxPreview = await svc.preview(nginxReq);
    const nginxYaml = nginxPreview.files[0]!.content;
    expect(nginxYaml).toContain('ingressClassName: nginx');
    expect(nginxYaml).toContain('path: /health');
    expect(nginxPreview.warnings.length).toBeGreaterThan(0);

    const directReq = LaunchAppRequestSchema.parse({
      runtime: 'k3s',
      templateId: 'custom',
      name: 'minha-api',
      namespace: 'apps',
      image: 'usuario/minha-api:latest',
      port: 3000,
      ingressClass: 'direct',
      exposePublic: true,
      publicHostname: 'api.exemplo.com',
    });
    const directPreview = await svc.preview(directReq);
    expect(directPreview.files[0]!.content).not.toContain('kind: Ingress');
  });

  it('gera preview Docker Compose seguro vinculado a 127.0.0.1 com mem_limit e healthcheck', async () => {
    const deps = createMockDeps();
    const svc = new GuidedDeployService(deps as never);

    const req = LaunchAppRequestSchema.parse({
      runtime: 'docker',
      templateId: 'postgres',
      name: 'pg-prod',
      image: 'postgres:16-alpine',
      port: 5432,
      hostPort: 5432,
      enableStorage: true,
      mountPath: '/var/lib/postgresql/data',
      exposePublic: false,
    });

    const preview = await svc.preview(req);
    expect(preview.runtime).toBe('docker');
    const compose = preview.files.find((f) => f.filename === 'compose.yml')!.content;
    expect(compose).toContain('127.0.0.1:5432:5432');
    expect(compose).toContain('mem_limit:');
    expect(compose).toContain('healthcheck:');
    expect(compose).toContain('vmcontrol.managed');
  });

  it('implanta app K3s com criação de namespace, senha forte gerada, rota Cloudflare e Health-Check', async () => {
    const deps = createMockDeps();
    const svc = new GuidedDeployService(deps as never);

    const req = LaunchAppRequestSchema.parse({
      runtime: 'k3s',
      templateId: 'n8n',
      name: 'meu-n8n',
      namespace: 'apps',
      image: 'n8nio/n8n:latest',
      port: 5678,
      enableStorage: true,
      mountPath: '/home/node/.n8n',
      exposePublic: true,
      publicHostname: 'n8n.exemplo.com',
      createDnsCname: true,
      createHealthCheck: true,
    });

    const res = await svc.launch(req);
    expect(res.ok).toBe(true);
    expect(res.publicUrl).toBe('https://n8n.exemplo.com');
    expect(res.generatedCredentials).toHaveLength(1);
    expect(res.generatedCredentials[0]!.key).toBe('N8N_ENCRYPTION_KEY');
    expect(res.generatedCredentials[0]!.value.length).toBeGreaterThanOrEqual(20);
    expect(deps.k8sCluster.createNamespace).toHaveBeenCalledWith('apps');
    expect(deps.k8sYaml.applyYaml).toHaveBeenCalledTimes(1);
    expect(deps.cloudflareApi.publishAppRoute).toHaveBeenCalledWith({
      hostname: 'n8n.exemplo.com',
      service: 'http://traefik.kube-system.svc.cluster.local:80',
      createDnsCname: true,
    });
    expect(deps.healthChecks.createTarget).toHaveBeenCalledWith({
      name: 'meu-n8n',
      url: 'https://n8n.exemplo.com',
      enabled: true,
      publicVisible: false,
    });
  });

  it('remove app K3s preservando PVC por padrão e limpando rota Cloudflare', async () => {
    const deps = createMockDeps();
    const svc = new GuidedDeployService(deps as never);

    const res = await svc.undeploy('k3s', 'apps/meu-n8n', {
      deleteData: false,
      unpublishRoute: true,
    });
    expect(res.ok).toBe(true);
    expect(res.removedResources).toContain('Deployment/apps/meu-n8n');
    expect(res.removedResources).toContain('CloudflareRoute/n8n.exemplo.com');
    expect(res.removedResources.some((r) => r.startsWith('PersistentVolumeClaim'))).toBe(false);
    expect(deps.cloudflareApi.unpublishAppRoute).toHaveBeenCalledWith('n8n.exemplo.com', true);
  });
});
