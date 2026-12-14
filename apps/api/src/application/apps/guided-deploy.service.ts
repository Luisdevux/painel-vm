import { dump as dumpYaml } from 'js-yaml';
import type {
  DeployCatalogResponse,
  DeployRuntime,
  GeneratedCredential,
  LaunchAppRequest,
  LaunchAppResponse,
  LaunchStepResult,
  ManagedAppSummary,
  PreviewAppResponse,
  UndeployAppRequest,
  UndeployAppResponse,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertValidK8sName, assertValidOciImage } from '../../domain/policies/k8s-validators.js';
import { assertValidStackName } from '../../domain/policies/docker-validators.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import type { DockerComposeService } from '../docker/docker-compose.service.js';
import type { DockerService } from '../docker/docker.service.js';
import type { K8sClusterService } from '../k8s/k8s-cluster.service.js';
import type { K8sYamlService } from '../k8s/k8s-yaml.service.js';
import type { CloudflareApiService } from '../monitoring/cloudflare-api.service.js';
import type { CloudflareMonitorService } from '../monitoring/cloudflare.service.js';
import type { HealthCheckService } from '../monitoring/health-check.service.js';
import {
  RESOURCE_PROFILES,
  type AppCatalogService,
  type CatalogRuntimeSpec,
} from './app-catalog.service.js';

const HOSTNAME_RE =
  /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const MANAGED_BY_LABEL = 'app.kubernetes.io/managed-by';
const INSTANCE_LABEL = 'app.kubernetes.io/instance';
const TEMPLATE_LABEL = 'vmcontrol.io/template';
const PUBLIC_URL_ANNOTATION = 'vmcontrol.io/public-url';
const HAS_STORAGE_ANNOTATION = 'vmcontrol.io/has-storage';

export interface GuidedDeployDeps {
  catalog: AppCatalogService;
  k8sProvider: K8sClientProvider;
  k8sCluster: K8sClusterService;
  k8sYaml: K8sYamlService;
  dockerService: DockerService;
  dockerCompose: DockerComposeService;
  cloudflareMonitor: CloudflareMonitorService;
  cloudflareApi: CloudflareApiService;
  healthChecks: HealthCheckService;
}

interface ResolvedEnvData {
  plainEnv: Array<{ key: string; value: string }>;
  secretEnv: Array<{ key: string; value: string }>;
  generatedCredentials: GeneratedCredential[];
}

function assertSafeHostname(raw: string): string {
  const clean = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!HOSTNAME_RE.test(clean)) {
    throw new ValidationError(
      `Domínio público inválido: "${raw}". Exemplo válido: app.seudominio.com`,
    );
  }
  return clean;
}

function escapeEnvValue(val: string): string {
  // Em .env do Docker Compose, $ é interpretado como interpolação de variável — escapamos como $$
  const escapedDollar = val.replace(/\$/g, '$$$$');
  if (/[\s#"'$`\\]/.test(val)) {
    return JSON.stringify(escapedDollar);
  }
  return escapedDollar;
}

export class GuidedDeployService {
  constructor(private readonly deps: GuidedDeployDeps) {}

  async getCatalog(): Promise<DeployCatalogResponse> {
    const [k8sOverview, dockerOverview, cfPublic, cfStatus] = await Promise.all([
      this.deps.k8sCluster.getOverview().catch(() => ({
        connected: false,
        namespaces: [],
      })),
      this.deps.dockerService.getOverview(0).catch(() => ({ available: false })),
      this.deps.cloudflareApi.getPublicConfig().catch(() => ({
        configured: false,
        zoneName: '',
      })),
      this.deps.cloudflareMonitor.getStatus().catch(() => ({ mode: 'none' })),
    ]);

    const namespaces = k8sOverview.connected
      ? k8sOverview.namespaces
          .filter((ns) => !ns.isSystem)
          .map((ns) => ns.name)
      : [];
    if (k8sOverview.connected && !namespaces.includes('apps')) {
      namespaces.unshift('apps');
    }

    let ingressClasses: string[] = [];
    if (k8sOverview.connected && this.deps.k8sProvider.isAvailable()) {
      try {
        const clients = this.deps.k8sProvider.requireClients();
        const res = await clients.networking.listIngressClass();
        ingressClasses = (res.items ?? [])
          .map((ic) => ic.metadata?.name)
          .filter((n): n is string => Boolean(n));
      } catch {
        ingressClasses = [];
      }
    }
    if (k8sOverview.connected && ingressClasses.length === 0) {
      ingressClasses = ['traefik'];
    }

    return {
      items: this.deps.catalog.listItems(),
      runtimes: {
        k3s: {
          available: Boolean(k8sOverview.connected),
          namespaces,
          ingressClasses,
        },
        docker: {
          available: Boolean(dockerOverview.available),
        },
      },
      cloudflare: {
        configured: Boolean(cfPublic.configured),
        zoneName: cfPublic.zoneName ?? '',
        tunnelMode: cfStatus.mode ?? 'none',
      },
    };
  }

  private resolveEnv(
    req: LaunchAppRequest,
    spec: CatalogRuntimeSpec | null,
    forPreview: boolean,
  ): ResolvedEnvData {
    const plainEnv: Array<{ key: string; value: string }> = [];
    const secretEnv: Array<{ key: string; value: string }> = [];
    const generatedCredentials: GeneratedCredential[] = [];
    const seen = new Set<string>();

    for (const field of spec?.item.fields ?? []) {
      const provided = (req.fields[field.key] ?? '').trim();
      let finalVal = provided || field.defaultValue;
      if (!finalVal && field.autoGenerateSecret) {
        if (forPreview) {
          finalVal = '<GERADO-AUTOMATICAMENTE-NO-DEPLOY>';
        } else {
          finalVal = this.deps.catalog.generateStrongSecret();
          generatedCredentials.push({
            label: field.label,
            key: field.key,
            value: finalVal,
          });
        }
      }
      if (!finalVal && field.required && !forPreview) {
        throw new ValidationError(`O campo "${field.label}" (${field.key}) é obrigatório.`);
      }
      if (!finalVal) continue;
      seen.add(field.key);
      if (field.isSecret) {
        secretEnv.push({ key: field.key, value: finalVal });
      } else {
        plainEnv.push({ key: field.key, value: finalVal });
      }
    }

    for (const entry of req.extraEnv) {
      const k = entry.key.trim();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      if (entry.isSecret) {
        secretEnv.push({ key: k, value: entry.value });
      } else {
        plainEnv.push({ key: k, value: entry.value });
      }
    }

    return { plainEnv, secretEnv, generatedCredentials };
  }

  private buildK8sManifestYaml(
    req: LaunchAppRequest,
    spec: CatalogRuntimeSpec | null,
    envData: ResolvedEnvData,
    hostname: string | null,
    forPreview: boolean,
  ): string {
    const ns = assertValidK8sName(req.namespace, 'namespace');
    const name = assertValidK8sName(req.name, 'application');
    const image = assertValidOciImage(req.image);
    const profile = RESOURCE_PROFILES[req.resourcePreset].k8s;

    const commonLabels: Record<string, string> = {
      app: name,
      [MANAGED_BY_LABEL]: 'vmcontrol',
      [INSTANCE_LABEL]: name,
      [TEMPLATE_LABEL]: req.templateId,
    };

    const docs: Record<string, unknown>[] = [];

    if (envData.secretEnv.length > 0) {
      const stringData: Record<string, string> = {};
      for (const s of envData.secretEnv) {
        stringData[s.key] = forPreview ? '***OCULTO-NO-PREVIEW***' : s.value;
      }
      docs.push({
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: {
          name: `${name}-secret`,
          namespace: ns,
          labels: commonLabels,
        },
        type: 'Opaque',
        stringData,
      });
    }

    if (req.enableStorage) {
      docs.push({
        apiVersion: 'v1',
        kind: 'PersistentVolumeClaim',
        metadata: {
          name: `${name}-data`,
          namespace: ns,
          labels: commonLabels,
        },
        spec: {
          accessModes: ['ReadWriteOnce'],
          resources: {
            requests: {
              storage: req.storageSize,
            },
          },
        },
      });
    }

    const containerPorts: Array<{ name: string; containerPort: number }> = [
      { name: 'http', containerPort: req.port },
    ];
    for (const extra of spec?.extraPorts ?? []) {
      if (extra.port !== req.port) {
        containerPorts.push({ name: extra.name, containerPort: extra.port });
      }
    }

    const probeAction = req.healthCheckPath?.trim()
      ? { httpGet: { path: req.healthCheckPath.trim(), port: req.port } }
      : { tcpSocket: { port: req.port } };

    const containerSpec: Record<string, unknown> = {
      name,
      image,
      ports: containerPorts,
      resources: {
        requests: { cpu: profile.cpuRequest, memory: profile.memRequest },
        limits: { cpu: profile.cpuLimit, memory: profile.memLimit },
      },
      readinessProbe: {
        ...probeAction,
        initialDelaySeconds: 8,
        periodSeconds: 10,
      },
      livenessProbe: {
        ...probeAction,
        initialDelaySeconds: 25,
        periodSeconds: 20,
      },
    };

    if (spec?.command) containerSpec.command = spec.command;
    if (spec?.args) containerSpec.args = spec.args;
    if (envData.plainEnv.length > 0) {
      containerSpec.env = envData.plainEnv.map((e) => ({ name: e.key, value: e.value }));
    }
    if (envData.secretEnv.length > 0) {
      containerSpec.envFrom = [{ secretRef: { name: `${name}-secret` } }];
    }
    if (req.enableStorage) {
      containerSpec.volumeMounts = [{ name: 'data', mountPath: req.mountPath }];
    }

    const podSpec: Record<string, unknown> = {
      containers: [containerSpec],
    };
    if (req.imagePullSecret?.trim()) {
      podSpec.imagePullSecrets = [{ name: assertValidK8sName(req.imagePullSecret, 'imagePullSecret') }];
    }
    if (req.enableStorage) {
      podSpec.volumes = [{ name: 'data', persistentVolumeClaim: { claimName: `${name}-data` } }];
    }

    const deploymentAnnotations: Record<string, string> = {
      [HAS_STORAGE_ANNOTATION]: req.enableStorage ? 'true' : 'false',
    };
    if (hostname) {
      deploymentAnnotations[PUBLIC_URL_ANNOTATION] = `https://${hostname}`;
    }

    docs.push({
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: {
        name,
        namespace: ns,
        labels: commonLabels,
        annotations: deploymentAnnotations,
      },
      spec: {
        replicas: req.replicas,
        selector: {
          matchLabels: { app: name, [INSTANCE_LABEL]: name },
        },
        template: {
          metadata: {
            labels: commonLabels,
          },
          spec: podSpec,
        },
      },
    });

    const servicePorts = containerPorts.map((p) => ({
      name: p.name,
      port: p.containerPort,
      targetPort: p.containerPort,
    }));

    docs.push({
      apiVersion: 'v1',
      kind: 'Service',
      metadata: {
        name: `${name}-svc`,
        namespace: ns,
        labels: commonLabels,
      },
      spec: {
        type: 'ClusterIP',
        selector: { app: name, [INSTANCE_LABEL]: name },
        ports: servicePorts,
      },
    });

    if (req.exposePublic && hostname && req.ingressClass !== 'direct') {
      const ingressClassName = assertValidK8sName(req.ingressClass || 'traefik', 'ingressClass');
      docs.push({
        apiVersion: 'networking.k8s.io/v1',
        kind: 'Ingress',
        metadata: {
          name: `${name}-ingress`,
          namespace: ns,
          labels: commonLabels,
        },
        spec: {
          ingressClassName,
          rules: [
            {
              host: hostname,
              http: {
                paths: [
                  {
                    path: '/',
                    pathType: 'Prefix',
                    backend: {
                      service: {
                        name: `${name}-svc`,
                        port: { number: req.port },
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      });
    }

    return docs.map((d) => dumpYaml(d, { noRefs: true, lineWidth: 120 }).trim()).join('\n---\n') + '\n';
  }

  private buildDockerComposeFiles(
    req: LaunchAppRequest,
    spec: CatalogRuntimeSpec | null,
    envData: ResolvedEnvData,
    hostname: string | null,
    forPreview: boolean,
  ): { composeYaml: string; envContent: string; boundHostPort: number } {
    const stackName = assertValidStackName(req.name);
    const image = assertValidOciImage(req.image);
    const profile = RESOURCE_PROFILES[req.resourcePreset].docker;
    const boundHostPort = req.hostPort ?? (req.port >= 1024 ? req.port : 8080);

    const labels: Record<string, string> = {
      'vmcontrol.managed': 'true',
      'vmcontrol.instance': stackName,
      'vmcontrol.template': req.templateId,
      'vmcontrol.has-storage': req.enableStorage ? 'true' : 'false',
    };
    if (hostname) {
      labels['vmcontrol.public-url'] = `https://${hostname}`;
    }

    const ports: string[] = [`127.0.0.1:${boundHostPort}:${req.port}`];
    for (const extra of spec?.extraPorts ?? []) {
      if (extra.port !== req.port && extra.port >= 1024) {
        ports.push(`127.0.0.1:${extra.port}:${extra.port}`);
      }
    }

    const serviceObj: Record<string, unknown> = {
      image,
      restart: 'unless-stopped',
      mem_limit: profile.memLimit,
      cpus: profile.cpus,
      ports,
      labels,
    };

    // Escapa '$' como '$$' em command/healthcheck do Compose para que o runtime do container
    // expanda variáveis do .env em vez de interpolá-las em texto puro no docker inspect
    const escapeComposeDollar = (arr: string[]) => arr.map((s) => s.replace(/\$/g, '$$$$'));

    if (spec?.command) serviceObj.command = escapeComposeDollar(spec.command);
    else if (spec?.args) serviceObj.command = escapeComposeDollar(spec.args);

    const allEnv = [...envData.plainEnv, ...envData.secretEnv];
    if (allEnv.length > 0) {
      serviceObj.env_file = ['.env'];
    }

    if (req.enableStorage) {
      serviceObj.volumes = [`${stackName}_data:${req.mountPath}`];
    }

    if (spec?.dockerHealthcheck) {
      serviceObj.healthcheck = {
        test: escapeComposeDollar(spec.dockerHealthcheck),
        interval: '20s',
        timeout: '5s',
        retries: 5,
      };
    }

    const composeObj: Record<string, unknown> = {
      services: {
        [stackName]: serviceObj,
      },
    };
    if (req.enableStorage) {
      composeObj.volumes = {
        [`${stackName}_data`]: {},
      };
    }

    const composeYaml = dumpYaml(composeObj, { noRefs: true, lineWidth: 120 });
    const envLines: string[] = [];
    for (const e of envData.plainEnv) {
      envLines.push(`${e.key}=${escapeEnvValue(e.value)}`);
    }
    for (const s of envData.secretEnv) {
      const displayVal = forPreview ? '***OCULTO-NO-PREVIEW***' : s.value;
      envLines.push(`${s.key}=${escapeEnvValue(displayVal)}`);
    }

    return {
      composeYaml,
      envContent: envLines.length > 0 ? `${envLines.join('\n')}\n` : '',
      boundHostPort,
    };
  }

  async preview(req: LaunchAppRequest): Promise<PreviewAppResponse> {
    const spec = this.deps.catalog.getSpec(req.templateId);
    const warnings: string[] = [];
    let hostname: string | null = null;

    if (req.exposePublic) {
      if (spec && !spec.item.allowPublicExpose) {
        warnings.push(
          'Atenção: bancos de dados e caches geralmente devem permanecer privados (sem domínio público HTTPS).',
        );
      }
      if (req.publicHostname?.trim()) {
        hostname = assertSafeHostname(req.publicHostname);
      } else {
        warnings.push('Informe o domínio/subdomínio público para gerar o Ingress e a rota Cloudflare.');
      }
    }

    const envData = this.resolveEnv(req, spec, true);

    if (req.runtime === 'k3s') {
      if (
        req.exposePublic &&
        req.ingressClass &&
        req.ingressClass !== 'traefik' &&
        req.ingressClass !== 'direct'
      ) {
        warnings.push(
          `Ingress configurado para controlador "${req.ingressClass}" (ingressClassName: ${req.ingressClass}). Confirme se ele está instalado no cluster e se o Cloudflare Tunnel aponta para esse controlador.`,
        );
      }
      const yaml = this.buildK8sManifestYaml(req, spec, envData, hostname, true);
      return {
        runtime: 'k3s',
        files: [{ filename: `${req.name}-manifests.yaml`, content: yaml, language: 'yaml' }],
        warnings,
      };
    }

    const { composeYaml, envContent, boundHostPort } = this.buildDockerComposeFiles(
      req,
      spec,
      envData,
      hostname,
      true,
    );
    const files: PreviewAppResponse['files'] = [
      { filename: 'compose.yml', content: composeYaml, language: 'yaml' },
    ];
    if (envContent) {
      files.push({ filename: '.env', content: envContent, language: 'env' });
    }
    const cfStatus = await this.deps.cloudflareMonitor.getStatus().catch(() => ({ mode: 'unavailable' as const }));
    if (req.exposePublic && cfStatus.mode === 'k3s') {
      warnings.push(
        `O Cloudflare Tunnel está rodando dentro do K3s. Certifique-se de que a porta local 127.0.0.1:${boundHostPort} esteja acessível pelo túnel ou prefira o runtime Kubernetes (K3s).`,
      );
    }

    return { runtime: 'docker', files, warnings };
  }

  async launch(req: LaunchAppRequest, actorEmail?: string): Promise<LaunchAppResponse> {
    const spec = this.deps.catalog.getSpec(req.templateId);
    const steps: LaunchStepResult[] = [];
    const notes: string[] = [];

    let hostname: string | null = null;
    if (req.exposePublic) {
      if (!req.publicHostname?.trim()) {
        throw new ValidationError('Informe o domínio público (ex: app.seudominio.com) para publicar com HTTPS.');
      }
      hostname = assertSafeHostname(req.publicHostname);
    }

    const envData = this.resolveEnv(req, spec, false);
    const cfPublic = await this.deps.cloudflareApi.getPublicConfig().catch(() => ({
      configured: false,
      zoneName: '',
    }));
    const cfStatus = await this.deps.cloudflareMonitor.getStatus().catch(() => ({ mode: 'unavailable' as const }));

    let appId = req.name;
    let appliedNamespace: string | null = null;
    let tunnelTargetService = 'http://traefik.kube-system.svc.cluster.local:80';

    if (req.runtime === 'k3s') {
      if (!this.deps.k8sProvider.isAvailable()) {
        throw new ValidationError('Cluster Kubernetes (K3s) não está disponível neste ambiente.');
      }
      const ns = assertValidK8sName(req.namespace, 'namespace');
      appliedNamespace = ns;
      appId = `${ns}/${req.name}`;

      // 1. Garante que o namespace existe
      const overview = await this.deps.k8sCluster.getOverview();
      const nsExists = overview.namespaces.some((n) => n.name === ns);
      if (!nsExists) {
        await this.deps.k8sCluster.createNamespace(ns);
        steps.push({
          step: 'Namespace Kubernetes',
          status: 'ok',
          message: `Namespace "${ns}" criado automaticamente.`,
        });
      } else {
        steps.push({
          step: 'Namespace Kubernetes',
          status: 'ok',
          message: `Usando namespace existente "${ns}".`,
        });
      }

      // 2. Gera e aplica manifests via Server-Side Apply
      const yaml = this.buildK8sManifestYaml(req, spec, envData, hostname, false);
      const applied = await this.deps.k8sYaml.applyYaml(yaml, false);
      steps.push({
        step: 'Recursos Kubernetes (K3s)',
        status: 'ok',
        message: `Aplicados: ${applied.applied.map((a) => `${a.kind}/${a.name}`).join(', ')}.`,
      });

      if (req.ingressClass === 'direct') {
        tunnelTargetService = `http://${req.name}-svc.${ns}.svc.cluster.local:${req.port}`;
      } else if (req.ingressClass === 'nginx') {
        tunnelTargetService =
          cfStatus.mode === 'k3s'
            ? 'http://ingress-nginx-controller.ingress-nginx.svc.cluster.local:80'
            : 'http://127.0.0.1:80';
      } else {
        tunnelTargetService =
          cfStatus.mode === 'k3s'
            ? 'http://traefik.kube-system.svc.cluster.local:80'
            : 'http://127.0.0.1:80';
      }
      notes.push(
        `Endereço interno no cluster: ${req.name}-svc.${ns}.svc.cluster.local:${req.port}`,
      );
    } else {
      // Docker Compose runtime
      const dockerOverview = await this.deps.dockerService.getOverview(0);
      if (!dockerOverview.available) {
        throw new ValidationError(
          'Docker Engine não está instalado/ativo nesta VM. Use o motor Kubernetes (K3s) ou instale Docker em uma VM compatível.',
        );
      }
      const { composeYaml, envContent, boundHostPort } = this.buildDockerComposeFiles(
        req,
        spec,
        envData,
        hostname,
        false,
      );

      // Checa colisão de porta host entre containers em execução
      const existingContainers = await this.deps.dockerService.listContainers(false);
      const portConflict = existingContainers.find(
        (c) =>
          c.state === 'running' &&
          c.composeProject !== req.name &&
          c.ports.some((p) => p.publicPort === boundHostPort),
      );
      if (portConflict) {
        throw new ValidationError(
          `A porta local ${boundHostPort} já está em uso pelo container "${portConflict.name}". Escolha outra porta host.`,
        );
      }

      await this.deps.dockerCompose.saveStack({
        name: req.name,
        composeYaml,
        envContent,
      });
      steps.push({
        step: 'Arquivos Docker Compose',
        status: 'ok',
        message: `Stack "${req.name}" salva com .env protegido (0600) e bind seguro em 127.0.0.1:${boundHostPort}.`,
      });

      await this.deps.dockerCompose.runAction(req.name, 'up');
      steps.push({
        step: 'Docker Compose Up',
        status: 'ok',
        message: `Container "${req.name}" iniciado com sucesso.`,
      });

      tunnelTargetService = `http://127.0.0.1:${boundHostPort}`;
      notes.push(`Acesso local na VM: http://127.0.0.1:${boundHostPort}`);
    }

    // 3. Publicação HTTPS via Cloudflare Tunnel + DNS CNAME
    let publicUrl: string | null = null;
    if (req.exposePublic && hostname) {
      publicUrl = `https://${hostname}`;
      if (cfPublic.configured) {
        try {
          const cfRes = await this.deps.cloudflareApi.publishAppRoute({
            hostname,
            service: tunnelTargetService,
            createDnsCname: req.createDnsCname,
          });
          steps.push({
            step: 'Cloudflare Tunnel & DNS HTTPS',
            status: 'ok',
            message: `Rota ${hostname} → ${tunnelTargetService}. ${cfRes.dnsMessage}`,
          });
        } catch (err) {
          steps.push({
            step: 'Cloudflare Tunnel & DNS HTTPS',
            status: 'warning',
            message: `App implantado, mas a rota Cloudflare falhou: ${err instanceof Error ? err.message : 'erro desconhecido'}. Você pode publicar depois na tela Domínios & Cloudflare.`,
          });
        }
      } else {
        steps.push({
          step: 'Cloudflare Tunnel & DNS HTTPS',
          status: 'warning',
          message:
            'Cloudflare API não configurada no painel. Configure o token em Domínios & Cloudflare para publicar a rota automaticamente.',
        });
      }

      // 3.5. Proteção opcional com Cloudflare Access (Zero Trust SSO)
      if (req.protectWithAccess) {
        if (cfPublic.configured) {
          const emails =
            req.accessAllowedEmails.length > 0
              ? req.accessAllowedEmails
              : actorEmail && actorEmail.includes('@')
                ? [actorEmail]
                : [];
          if (emails.length === 0) {
            steps.push({
              step: 'Cloudflare Access (Zero Trust)',
              status: 'warning',
              message:
                'Nenhum e-mail autorizado informado para criar a política Access. Configure em Domínios & Cloudflare → Access.',
            });
          } else {
            try {
              const accessApp = await this.deps.cloudflareApi.createOrUpdateAccessApp({
                name: req.name,
                domain: hostname,
                sessionDuration: '24h',
                allowedEmails: emails,
                allowedEmailDomains: [],
              });
              steps.push({
                step: 'Cloudflare Access (Zero Trust)',
                status: 'ok',
                message: `Proteção SSO ativada em ${accessApp.domain} para ${accessApp.allowedEmails.length} e-mail(s).`,
              });
            } catch (err) {
              steps.push({
                step: 'Cloudflare Access (Zero Trust)',
                status: 'warning',
                message: `App publicado, mas a regra Access falhou: ${err instanceof Error ? err.message : 'erro desconhecido'}.`,
              });
            }
          }
        } else {
          steps.push({
            step: 'Cloudflare Access (Zero Trust)',
            status: 'skipped',
            message: 'Cloudflare API não configurada — proteção Access ignorada.',
          });
        }
      }

      // 4. Health-check SLA opcional
      if (req.createHealthCheck) {
        try {
          const existingHc = await this.deps.healthChecks.listWithStatus(true);
          const alreadyMonitored = existingHc.targets.some(
            (t) => t.url.replace(/\/$/, '').toLowerCase() === publicUrl!.toLowerCase(),
          );
          if (alreadyMonitored) {
            steps.push({
              step: 'Monitoramento SLA (Health-Check)',
              status: 'skipped',
              message: `A URL ${publicUrl} já possui health-check cadastrado.`,
            });
          } else {
            await this.deps.healthChecks.createTarget({
              name: req.name,
              url: publicUrl,
              enabled: true,
              publicVisible: false,
            });
            steps.push({
              step: 'Monitoramento SLA (Health-Check)',
              status: 'ok',
              message: `Monitoramento automático ativado para ${publicUrl}.`,
            });
          }
        } catch (err) {
          steps.push({
            step: 'Monitoramento SLA (Health-Check)',
            status: 'warning',
            message: `Health-check não criado automaticamente: ${err instanceof Error ? err.message : 'MongoDB desconectado'}.`,
          });
        }
      }
    }

    return {
      ok: true,
      runtime: req.runtime,
      id: appId,
      name: req.name,
      namespace: appliedNamespace,
      publicUrl,
      steps,
      generatedCredentials: envData.generatedCredentials,
      notes,
    };
  }

  async listManagedApps(): Promise<ManagedAppSummary[]> {
    const apps: ManagedAppSummary[] = [];

    // 1. K3s apps gerenciados pelo VM Control
    if (this.deps.k8sProvider.isAvailable()) {
      try {
        const { apps: k8sApps } = this.deps.k8sProvider.requireClients();
        const depsRes = await k8sApps.listDeploymentForAllNamespaces({
          labelSelector: `${MANAGED_BY_LABEL}=vmcontrol`,
        });
        for (const dep of depsRes.items ?? []) {
          const ns = dep.metadata?.namespace ?? 'default';
          const name = dep.metadata?.name ?? 'unknown';
          const desired = dep.spec?.replicas ?? 1;
          const ready = dep.status?.readyReplicas ?? 0;
          const status: ManagedAppSummary['status'] =
            desired === 0
              ? 'stopped'
              : ready >= desired
                ? 'running'
                : 'degraded';
          apps.push({
            id: `${ns}/${name}`,
            runtime: 'k3s',
            name,
            templateId: dep.metadata?.labels?.[TEMPLATE_LABEL] ?? null,
            namespace: ns,
            image: dep.spec?.template?.spec?.containers?.[0]?.image ?? '',
            status,
            replicasReady: ready,
            replicasDesired: desired,
            publicUrl: dep.metadata?.annotations?.[PUBLIC_URL_ANNOTATION] ?? null,
            hasStorage: dep.metadata?.annotations?.[HAS_STORAGE_ANNOTATION] === 'true',
            createdAt: dep.metadata?.creationTimestamp
              ? new Date(dep.metadata.creationTimestamp).toISOString()
              : null,
          });
        }
      } catch {
        // Degradação graciosa se K3s estiver indisponível
      }
    }

    // 2. Docker Compose stacks criadas pelo VM Control
    try {
      const dockerOverview = await this.deps.dockerService.getOverview(0);
      if (dockerOverview.available) {
        const [stacks, containers] = await Promise.all([
          this.deps.dockerCompose.listStacks(),
          this.deps.dockerService.listContainers(false),
        ]);
        for (const stack of stacks) {
          const stackContainers = containers.filter(
            (c) => (c.composeProject ?? '').toLowerCase() === stack.name.toLowerCase(),
          );
          const first = stackContainers[0];
          // Só inclui se criado via App Store (ou dentro de docker-stacks/)
          const isManagedDir = Boolean(stack.dirPath?.includes('docker-stacks'));
          if (!isManagedDir && !first) continue;
          let publicUrl: string | null = null;
          let templateId: string | null = null;
          let hasStorage = false;
          if (first) {
            try {
              const inspected = await this.deps.dockerService.inspectContainer(first.id);
              if (!isManagedDir && inspected.labels['vmcontrol.managed'] !== 'true') continue;
              publicUrl = inspected.labels['vmcontrol.public-url'] ?? null;
              templateId = inspected.labels['vmcontrol.template'] ?? null;
              hasStorage = inspected.labels['vmcontrol.has-storage'] === 'true';
            } catch {
              if (!isManagedDir) continue;
            }
          }
          apps.push({
            id: stack.name,
            runtime: 'docker',
            name: stack.name,
            templateId,
            namespace: null,
            image: first?.image ?? 'docker-compose',
            status:
              stack.status === 'running'
                ? 'running'
                : stack.status === 'partial'
                  ? 'degraded'
                  : 'stopped',
            replicasReady: stack.runningServices,
            replicasDesired: Math.max(1, stack.totalServices),
            publicUrl,
            hasStorage,
            createdAt: first?.createdAt ?? null,
          });
        }
      }
    } catch {
      // Docker indisponível
    }

    return apps.sort((a, b) => a.name.localeCompare(b.name));
  }

  async undeploy(
    runtime: DeployRuntime,
    rawId: string,
    body: UndeployAppRequest,
  ): Promise<UndeployAppResponse> {
    const removedResources: string[] = [];
    const warnings: string[] = [];
    let publicUrl: string | null = null;

    if (runtime === 'k3s') {
      const [rawNs, rawName] = rawId.includes('/') ? rawId.split('/', 2) : ['apps', rawId];
      const ns = assertValidK8sName(rawNs ?? 'apps', 'namespace');
      const name = assertValidK8sName(rawName ?? '', 'application');
      const { apps, core, networking } = this.deps.k8sProvider.requireClients();

      try {
        const dep = await apps.readNamespacedDeployment({ namespace: ns, name });
        publicUrl = dep.metadata?.annotations?.[PUBLIC_URL_ANNOTATION] ?? null;
      } catch {
        throw new NotFoundError(`Aplicação K3s ${ns}/${name} não encontrada.`);
      }

      const tryDelete = async (label: string, fn: () => Promise<unknown>) => {
        try {
          await fn();
          removedResources.push(label);
        } catch {
          // Recurso opcional pode não existir
        }
      };

      await tryDelete(`Deployment/${ns}/${name}`, () =>
        apps.deleteNamespacedDeployment({ namespace: ns, name }),
      );
      await tryDelete(`Service/${ns}/${name}-svc`, () =>
        core.deleteNamespacedService({ namespace: ns, name: `${name}-svc` }),
      );
      await tryDelete(`Ingress/${ns}/${name}-ingress`, () =>
        networking.deleteNamespacedIngress({ namespace: ns, name: `${name}-ingress` }),
      );
      await tryDelete(`Secret/${ns}/${name}-secret`, () =>
        core.deleteNamespacedSecret({ namespace: ns, name: `${name}-secret` }),
      );

      if (body.deleteData) {
        await tryDelete(`PersistentVolumeClaim/${ns}/${name}-data`, () =>
          core.deleteNamespacedPersistentVolumeClaim({ namespace: ns, name: `${name}-data` }),
        );
      } else {
        warnings.push(
          `Dados persistentes (PVC ${name}-data, se existir) foram preservados por segurança.`,
        );
      }
    } else {
      const stackName = assertValidStackName(rawId);
      const managed = await this.listManagedApps();
      const found = managed.find((a) => a.runtime === 'docker' && a.id === stackName);
      publicUrl = found?.publicUrl ?? null;

      await this.deps.dockerCompose.deleteStack(stackName, body.deleteData);
      removedResources.push(
        body.deleteData ? `DockerStack/${stackName} (+ volumes)` : `DockerStack/${stackName}`,
      );
      if (!body.deleteData) {
        warnings.push('Volumes Docker nomeados foram preservados por segurança.');
      }
    }

    if (body.unpublishRoute && publicUrl) {
      try {
        const hostname = new URL(publicUrl).hostname;
        const cfRes = await this.deps.cloudflareApi.unpublishAppRoute(hostname, true);
        if (cfRes.routeRemoved) {
          removedResources.push(`CloudflareRoute/${hostname}`);
        }
        if (cfRes.dnsDeleted) {
          removedResources.push(`CloudflareDNS/${hostname}`);
        }
      } catch (err) {
        warnings.push(
          `Falha ao remover rota Cloudflare automaticamente: ${err instanceof Error ? err.message : 'erro'}`,
        );
      }
    }

    return { ok: true, removedResources, warnings };
  }
}
