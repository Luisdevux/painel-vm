import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { AppCatalogService } from './application/apps/app-catalog.service.js';
import { DatabaseService } from './application/apps/database.service.js';
import { GuidedDeployService } from './application/apps/guided-deploy.service.js';
import { MinecraftService } from './application/apps/minecraft.service.js';
import { ProjectsService } from './application/apps/projects.service.js';
import { AuditService } from './application/audit/audit.service.js';
import { AllowedEmailsService } from './application/auth/allowed-emails.service.js';
import { CloudflareJwtService } from './application/auth/cloudflare-jwt.service.js';
import { LocalAuthService } from './application/auth/local-auth.service.js';
import { SudoPinService } from './application/auth/sudo-pin.service.js';
import { BackupService } from './application/backups/backup.service.js';
import { DockerComposeService } from './application/docker/docker-compose.service.js';
import { DockerService } from './application/docker/docker.service.js';
import { FileManagerService } from './application/files/file-manager.service.js';
import { CronService } from './application/host/cron.service.js';
import { DeployWebhooksService } from './application/host/deploy-webhooks.service.js';
import { GitReposService } from './application/host/git-repos.service.js';
import { HostSystemService } from './application/host/host-system.service.js';
import { NetworkSecurityService } from './application/host/network-security.service.js';
import { PackagesPowerService } from './application/host/packages-power.service.js';
import { ProcessService } from './application/host/process.service.js';
import { ReverseProxyService } from './application/host/reverse-proxy.service.js';
import { SystemdService } from './application/host/systemd.service.js';
import { K8sClusterService } from './application/k8s/k8s-cluster.service.js';
import { K8sConfigNetworkService } from './application/k8s/k8s-config-network.service.js';
import { K8sDependencyService } from './application/k8s/k8s-dependency.service.js';
import { K8sStartService } from './application/k8s/k8s-start.service.js';
import { K8sWorkloadService } from './application/k8s/k8s-workload.service.js';
import { K8sYamlService } from './application/k8s/k8s-yaml.service.js';
import { LiveConnectionsService } from './application/map/live-connections.service.js';
import { SystemMapService } from './application/map/system-map.service.js';
import { MetricsCollector } from './application/metrics/metrics.collector.js';
import { AlertsService } from './application/monitoring/alerts.service.js';
import { CloudflareApiService } from './application/monitoring/cloudflare-api.service.js';
import { CloudflareMonitorService } from './application/monitoring/cloudflare.service.js';
import { DiskService } from './application/monitoring/disk.service.js';
import {
  extractOriginHost,
  HealthCheckService,
} from './application/monitoring/health-check.service.js';
import { ImageUpdatesService } from './application/monitoring/image-updates.service.js';
import { LogExplorerService } from './application/monitoring/log-explorer.service.js';
import { OciCostService } from './application/monitoring/oci-cost.service.js';
import { SnippetsService } from './application/snippets/snippets.service.js';
import { BucketsService } from './application/storage/buckets.service.js';
import { createK8sGarageAccessResolver } from './application/storage/garage-admin.service.js';
import { GarageServersService } from './application/storage/garage-servers.service.js';
import { S3AccountsService } from './application/storage/s3-accounts.service.js';
import { AppearanceService } from './application/system/appearance.service.js';
import { OverviewLayoutService } from './application/system/overview-layout.service.js';
import { PanelConfigTransferService } from './application/system/panel-config-transfer.service.js';
import { PanelDatabaseService } from './application/system/panel-database.service.js';
import { PanelPreferencesService } from './application/system/panel-preferences.service.js';
import { SidebarLayoutService } from './application/system/sidebar-layout.service.js';
import { SystemStatusService } from './application/system/system-status.service.js';
import type { AppEnv } from './config/env.js';
import { ForbiddenError } from './domain/errors/app-error.js';
import { MongoManager } from './infrastructure/database/mongo.js';
import { DockerEngineClient } from './infrastructure/docker/docker-client.js';
import { K8sClientProvider } from './infrastructure/k8s/k8s-client.js';
import { CommandRunner } from './infrastructure/os/command-runner.js';
import { ProcReader } from './infrastructure/os/proc-reader.js';
import { PtyManager } from './infrastructure/os/pty-manager.js';
import { CryptoVault } from './infrastructure/security/crypto-vault.js';
import { EncryptedSettingsService } from './infrastructure/security/encrypted-settings.service.js';
import { LocalSecurityStore } from './infrastructure/security/local-security-store.js';
import { createAuthMiddleware } from './presentation/middlewares/auth.middleware.js';
import { errorHandler } from './presentation/middlewares/error-handler.js';
import { buildAllowedOrigins, createOriginGuard } from './presentation/middlewares/origin-guard.js';
import {
  renderStandaloneStatusPageHtml,
  renderStatusFaviconSvg,
} from './presentation/public-status-html.js';
import { registerAlertsRoutes } from './presentation/routes/alerts.routes.js';
import { registerAppsRoutes } from './presentation/routes/apps.routes.js';
import { registerAuditRoutes } from './presentation/routes/audit.routes.js';
import { registerAuthRoutes, registerPublicAuthRoutes } from './presentation/routes/auth.routes.js';
import { registerBackupsRoutes } from './presentation/routes/backups.routes.js';
import { registerBucketsRoutes } from './presentation/routes/buckets.routes.js';
import { registerGarageRoutes } from './presentation/routes/garage.routes.js';
import { registerS3AccountsRoutes } from './presentation/routes/s3-accounts.routes.js';
import { registerDatabasesRoutes } from './presentation/routes/databases.routes.js';
import { registerDeployRoutes } from './presentation/routes/deploy.routes.js';
import { registerDockerRoutes } from './presentation/routes/docker.routes.js';
import { registerFilesRoutes } from './presentation/routes/files.routes.js';
import { registerGitRoutes, registerPublicWebhookRoutes } from './presentation/routes/git.routes.js';
import { registerHealthRoutes } from './presentation/routes/health.routes.js';
import { registerHostRoutes } from './presentation/routes/host.routes.js';
import { registerImageUpdatesRoutes } from './presentation/routes/image-updates.routes.js';
import { registerK8sRoutes } from './presentation/routes/k8s.routes.js';
import { registerLogsRoutes } from './presentation/routes/logs.routes.js';
import { registerMapRoutes } from './presentation/routes/map.routes.js';
import { registerMetricsRoutes } from './presentation/routes/metrics.routes.js';
import { registerOciRoutes } from './presentation/routes/oci.routes.js';
import { registerProxyRoutes } from './presentation/routes/proxy.routes.js';
import {
  registerMonitoringRoutes,
  registerPublicStatusRoutes,
} from './presentation/routes/monitoring.routes.js';
import { registerSnippetsRoutes } from './presentation/routes/snippets.routes.js';
import { registerSystemRoutes } from './presentation/routes/system.routes.js';
import { registerDockerExecWs } from './presentation/ws/docker-exec.ws.js';
import { registerDockerLogsWs } from './presentation/ws/docker-logs.ws.js';
import { registerFilesTailWs } from './presentation/ws/files-tail.ws.js';
import { registerHostJournalWs } from './presentation/ws/host-journal.ws.js';
import { registerHostPackagesWs } from './presentation/ws/host-packages.ws.js';
import { registerHostTerminalWs } from './presentation/ws/host-terminal.ws.js';
import { registerK8sExecWs } from './presentation/ws/k8s-exec.ws.js';
import { registerK8sLogsWs } from './presentation/ws/k8s-logs.ws.js';
import { registerMetricsStreamWs } from './presentation/ws/metrics-stream.ws.js';

export interface AppContext {
  app: FastifyInstance;
  mongo: MongoManager;
  metricsCollector: MetricsCollector;
  healthCheckService: HealthCheckService;
  alertsService: AlertsService;
  backupService: BackupService;
  ptyManager: PtyManager;
  sudoPin: SudoPinService;
  bootstrapLocalAuth: () => Promise<void>;
}

export async function buildApp(env: AppEnv, opts?: { logger?: boolean }): Promise<AppContext> {
  const isHttpsOrigin = (() => {
    try {
      return new URL(env.PUBLIC_ORIGIN).protocol === 'https:';
    } catch {
      return false;
    }
  })();

  const app = Fastify({
    logger: opts?.logger ?? env.NODE_ENV !== 'test',
    // Confia apenas em proxies locais/rede privada (cloudflared, Traefik, Nginx, Caddy), bloqueando X-Forwarded-For spoofado
    trustProxy: ['loopback', 'uniquelocal'],
    bodyLimit: 6 * 1024 * 1024, // 6 MiB para suportar edição de arquivos de até 2 MiB + metadados JSON
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);

  // Rate limit global roda primeiro (protege tanto o painel quanto o subdomínio público de status)
  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  // Referência preenchida logo após instanciar HealthCheckService para o guard hermético de host
  let statusHostService: HealthCheckService | null = null;
  const adminOriginHost = extractOriginHost(env.PUBLIC_ORIGIN);
  const adminOriginHostWithPort = (() => {
    try {
      return new URL(env.PUBLIC_ORIGIN).host.toLowerCase();
    } catch {
      return adminOriginHost;
    }
  })();
  const isProdHttps = env.NODE_ENV === 'production' && isHttpsOrigin;
  const isolatedStatusRequests = new WeakSet<object>();

  /**
   * Isolamento hermético por Host para o subdomínio público dedicado da Status Page
   * (ex.: status.seudominio.com).
   *
   * Roda ANTES de helmet, cors, cookies, websocket, static assets e qualquer rota admin:
   * - Nunca entrega JS/CSS/rotas/strings do painel administrativo
   * - Aceita exclusivamente GET/HEAD em /, /status, /api/public/status e /favicon.svg
   * - Qualquer outro caminho ou método recebe 404/405 opaco imediatamente
   */
  app.addHook('onRequest', async (request, reply) => {
    const publicHost = statusHostService?.getCachedPublicHost();
    if (!publicHost) return;

    const rawHost = request.headers.host;
    const incomingHost =
      typeof rawHost === 'string' ? rawHost.split(':')[0]!.trim().toLowerCase() : '';
    if (!incomingHost || incomingHost !== publicHost) return;
    // Trava anti-lockout: jamais isola o domínio administrativo principal
    if (adminOriginHost && incomingHost === adminOriginHost) return;

    isolatedStatusRequests.add(request);

    reply.header('X-Frame-Options', 'DENY');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Robots-Tag', 'noindex, nofollow');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isHttpsOrigin) {
      reply.header('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }

    // Bloqueia WebSockets e qualquer método mutante no subdomínio público
    if (request.headers.upgrade?.toLowerCase() === 'websocket') {
      reply.header('Cache-Control', 'no-store');
      return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
    }

    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      reply.header('Allow', 'GET, HEAD');
      reply.header('Cache-Control', 'no-store');
      return reply.status(405).type('text/plain; charset=utf-8').send('Method Not Allowed');
    }

    const pathname = request.url.split('?')[0] ?? '/';

    if (pathname === '/api/public/status') {
      const data = await statusHostService!.getPublicStatusPage();
      reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      reply.header('Cache-Control', 'public, max-age=15');
      if (!data.enabled) {
        return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
      }
      return reply.status(200).type('application/json; charset=utf-8').send(data);
    }

    if (pathname === '/favicon.svg') {
      const data = await statusHostService!.getPublicStatusPage();
      if (!data.enabled) {
        reply.header('Cache-Control', 'no-store');
        return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
      }
      reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
      reply.header('Cache-Control', 'public, max-age=60');
      return reply
        .status(200)
        .type('image/svg+xml; charset=utf-8')
        .send(renderStatusFaviconSvg(data.overallStatus));
    }

    if (pathname === '/status') {
      const data = await statusHostService!.getPublicStatusPage();
      if (!data.enabled) {
        reply.header('Cache-Control', 'no-store');
        return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
      }
      reply.header('Cache-Control', 'no-store');
      return reply.redirect('/', 302);
    }

    if (pathname === '/') {
      const data = await statusHostService!.getPublicStatusPage();
      if (!data.enabled) {
        reply.header('Cache-Control', 'no-store');
        return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
      }
      const { html, csp } = renderStandaloneStatusPageHtml(data);
      reply.header('Content-Security-Policy', csp);
      reply.header('Cache-Control', 'no-store');
      return reply.status(200).type('text/html; charset=utf-8').send(html);
    }

    // Qualquer outra rota (/api/*, /assets/*, /settings, /host/*, etc.) é bloqueada com 404 opaco
    reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('Cache-Control', 'no-store');
    return reply.status(404).type('text/plain; charset=utf-8').send('Not Found');
  });

  // Segurança HTTP base (OWASP A05) — adapta upgrade-insecure-requests/HSTS para LAN HTTP quando necessário
  await app.register(helmet, {
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: isProdHttps ? undefined : false,
    crossOriginOpenerPolicy: isProdHttps ? undefined : false,
    contentSecurityPolicy:
      env.NODE_ENV === 'production'
        ? {
            directives: {
              defaultSrc: ["'self'"],
              scriptSrc: ["'self'"],
              styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
              fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
              imgSrc: ["'self'", 'data:', 'blob:'],
              connectSrc: adminOriginHostWithPort
                ? ["'self'", `${isHttpsOrigin ? 'wss' : 'ws'}://${adminOriginHostWithPort}`]
                : ["'self'"],
              frameSrc: ["'self'", 'blob:'],
              workerSrc: ["'self'"],
              manifestSrc: ["'self'"],
              frameAncestors: ["'none'"],
              objectSrc: ["'none'"],
              baseUri: ["'self'"],
              upgradeInsecureRequests: isHttpsOrigin ? [] : null,
            },
          }
        : false,
  });

  // OWASP A02/A05: Impede cache de respostas sensíveis da API e garante shell/SW sempre atualizados
  app.addHook('onSend', async (request, reply) => {
    if (isolatedStatusRequests.has(request)) return;
    const pathname = request.url.split('?')[0] ?? '';
    if (pathname === '/api/public/status') {
      reply.header('Cache-Control', 'public, max-age=15');
    } else if (/^\/api\/apps\/minecraft\/players\/[^/]+\/avatar$/.test(pathname)) {
      if (!reply.getHeader('cache-control')) {
        reply.header('Cache-Control', 'private, max-age=3600');
      }
    } else if (pathname.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      reply.header('Pragma', 'no-cache');
    } else if (pathname.startsWith('/assets/')) {
      reply.header(
        'Cache-Control',
        reply.statusCode < 400 ? 'public, max-age=31536000, immutable' : 'no-store',
      );
    } else if (
      pathname === '/' ||
      pathname === '/index.html' ||
      pathname === '/sw.js' ||
      pathname === '/manifest.webmanifest'
    ) {
      reply.header('Cache-Control', 'no-cache, must-revalidate');
    }
  });

  const allowedOrigins = buildAllowedOrigins(env);
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.has(origin)) {
        cb(null, true);
        return;
      }
      cb(new ForbiddenError(`Origin não autorizado: ${origin}`), false);
    },
    credentials: true,
  });

  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      files: 1,
      fileSize: 512 * 1024 * 1024, // 512 MiB streaming upload limit
    },
  });
  await app.register(websocket, {
    options: {
      maxPayload: 512 * 1024, // 512 KiB por frame WebSocket
    },
  });

  // Infraestrutura e serviços (DI explícito)
  const runner = new CommandRunner();
  const procReader = new ProcReader(runner);
  const localStore = new LocalSecurityStore(env.localSecurityStoreAbs);
  const cryptoVault = new CryptoVault(env.SUDO_COOKIE_SECRET);

  // Resolve URI MongoDB efetiva (override criptografado no cofre local 0600 prevalece sobre .env)
  let effectiveMongoUri = env.MONGODB_URI;
  const savedMongoEnc = localStore.read().mongoUriEncrypted;
  if (savedMongoEnc) {
    try {
      const dec = cryptoVault.decryptJson<{ uri?: string }>(savedMongoEnc);
      if (dec?.uri?.trim()) effectiveMongoUri = dec.uri.trim();
    } catch {
      // Fallback seguro para env.MONGODB_URI se a chave de cofre tiver mudado
    }
  }
  const mongo = new MongoManager(effectiveMongoUri);
  const encryptedSettings = new EncryptedSettingsService(cryptoVault, mongo, localStore);
  const panelPreferences = new PanelPreferencesService(env.SUDO_TTL_SECONDS, mongo, localStore);
  const localAuth = new LocalAuthService(
    env.SUDO_COOKIE_SECRET,
    env.LOCAL_SESSION_TTL_SECONDS,
    mongo,
    localStore,
  );
  const allowedEmailsService = new AllowedEmailsService(
    env.allowedEmails,
    mongo,
    localStore,
    env.NODE_ENV !== 'production' && env.DEV_AUTH_BYPASS ? env.DEV_USER_EMAIL : undefined,
    env.AUTH_MODE === 'local' ? () => localAuth.getOwnerEmail() : undefined,
  );
  const bootstrapLocalAuth = async () => {
    if (env.AUTH_MODE === 'local' && env.LOCAL_AUTH_EMAIL && env.LOCAL_AUTH_PASSWORD) {
      await localAuth.bootstrapFromEnv(env.LOCAL_AUTH_EMAIL, env.LOCAL_AUTH_PASSWORD);
      const bootstrappedOwner = localAuth.getOwnerEmail();
      if (bootstrappedOwner) {
        await allowedEmailsService.ensureEmailRegistered(bootstrappedOwner);
      }
    }
  };
  const cfJwt = new CloudflareJwtService({
    teamDomain: env.CF_ACCESS_TEAM_DOMAIN,
    audience: env.CF_ACCESS_AUD,
    allowedEmails: env.allowedEmails,
    isEmailAllowed: (email) => allowedEmailsService.isEmailAllowed(email),
  });
  const sudoPin = new SudoPinService(env.SUDO_COOKIE_SECRET, env.SUDO_TTL_SECONDS, mongo, localStore, {
    isOwner: (email) => allowedEmailsService.isOwner(email),
    getTtlSeconds: () => panelPreferences.getCached().sudoTtlSeconds,
  });
  const audit = new AuditService(mongo);
  const metricsCollector = new MetricsCollector(
    procReader,
    mongo,
    env.METRICS_COLLECT_INTERVAL_MS,
    env.METRICS_FLUSH_INTERVAL_MS,
  );
  const diskService = new DiskService(runner, env.APLICACOES_ROOT);
  const k8sProvider = new K8sClientProvider(env.KUBECONFIG_PATH);
  const systemStatus = new SystemStatusService(env, mongo, k8sProvider);
  const cloudflareMonitor = new CloudflareMonitorService(runner, k8sProvider);
  const cloudflareApiService = new CloudflareApiService(encryptedSettings);
  const ptyManager = new PtyManager(env.repoRoot);
  const processService = new ProcessService(runner);
  const reverseProxyService = new ReverseProxyService(runner);
  const systemdService = new SystemdService(runner, env.PANEL_SERVICE_NAME);
  const cronService = new CronService(runner);
  const packagesPowerService = new PackagesPowerService(runner);
  const networkSecurityService = new NetworkSecurityService(runner);
  const hostSystemService = new HostSystemService(runner, k8sProvider);
  const gitReposService = new GitReposService(
    env.APLICACOES_ROOT,
    env.repoRoot,
    runner,
    env.PANEL_SERVICE_NAME,
  );
  const k8sCluster = new K8sClusterService(k8sProvider);
  const k8sWorkloads = new K8sWorkloadService(k8sProvider);
  const k8sConfigNet = new K8sConfigNetworkService(k8sProvider, runner);
  const k8sYaml = new K8sYamlService(k8sProvider);
  const k8sDependencies = new K8sDependencyService(k8sProvider);
  const k8sStart = new K8sStartService(k8sDependencies, k8sWorkloads);
  const healthCheckService = new HealthCheckService(mongo, 60_000, {
    publicOrigin: env.PUBLIC_ORIGIN,
    listenHost: env.HOST,
    listenPort: env.PORT,
    cloudflareApi: cloudflareApiService,
    cloudflareMonitor,
    k8sConfigNet,
    vault: encryptedSettings,
  });
  await healthCheckService.hydrateStatusPageConfig();
  statusHostService = healthCheckService;
  let resetOciOnDbChange: (() => void) | null = null;
  let resetMinecraftOnDbChange: (() => void) | null = null;
  const panelDatabase = new PanelDatabaseService(
    mongo,
    cryptoVault,
    localStore,
    encryptedSettings,
    env.MONGODB_URI,
    async () => {
      await Promise.allSettled([
        encryptedSettings.reloadFromMongo(),
        localAuth.reloadFromMongo(),
        allowedEmailsService.reloadFromMongo(),
        sudoPin.reloadFromMongo(),
        panelPreferences.reloadFromMongo(),
      ]);
      healthCheckService.resetAfterDatabaseChange();
      resetOciOnDbChange?.();
      resetMinecraftOnDbChange?.();
    },
  );
  const dockerClient = new DockerEngineClient(env.DOCKER_SOCKET_PATH);
  const dockerService = new DockerService(dockerClient);
  const dockerComposeService = new DockerComposeService(env.APLICACOES_ROOT, dockerService, runner);
  const fileManager = new FileManagerService(env.APLICACOES_ROOT, runner, env.repoRoot);
  const minecraftService = new MinecraftService(
    env.APLICACOES_ROOT,
    mongo,
    k8sProvider,
    k8sWorkloads,
    runner,
  );
  const projectsService = new ProjectsService(k8sCluster, k8sWorkloads, k8sConfigNet);
  const snippets = new SnippetsService(mongo);
  const appCatalogService = new AppCatalogService();
  const guidedDeployService = new GuidedDeployService({
    catalog: appCatalogService,
    k8sProvider,
    k8sCluster,
    k8sYaml,
    dockerService,
    dockerCompose: dockerComposeService,
    cloudflareMonitor,
    cloudflareApi: cloudflareApiService,
    healthChecks: healthCheckService,
  });
  const backupService = new BackupService(
    encryptedSettings,
    mongo,
    runner,
    k8sCluster,
    env.APLICACOES_ROOT,
    env.repoRoot,
    minecraftService,
  );
  const bucketsService = new BucketsService(encryptedSettings);
  const garageServers = new GarageServersService(
    encryptedSettings,
    createK8sGarageAccessResolver(k8sProvider, {
      namespace: env.GARAGE_NAMESPACE,
      service: env.GARAGE_SERVICE,
      secret: env.GARAGE_SECRET,
      s3PublicUrl: env.GARAGE_S3_PUBLIC_URL,
    }),
    bucketsService,
    cloudflareApiService,
  );
  bucketsService.publicEndpointFor = (url) => garageServers.publicS3For(url);
  const s3AccountsService = new S3AccountsService(encryptedSettings, bucketsService);
  const databaseService = new DatabaseService(k8sProvider, dockerService, backupService);
  const deployWebhooksService = new DeployWebhooksService({
    vault: encryptedSettings,
    gitRepos: gitReposService,
    systemd: systemdService,
    k8sWorkloads,
    dockerCompose: dockerComposeService,
    audit,
  });
  const logExplorerService = new LogExplorerService({
    systemd: systemdService,
    k8sWorkloads,
    docker: dockerService,
    dockerClient,
    aplicacoesRoot: env.APLICACOES_ROOT,
    repoRoot: env.repoRoot,
    panelServiceName: env.PANEL_SERVICE_NAME,
  });
  const ociCostService = new OciCostService(encryptedSettings);
  const imageUpdatesService = new ImageUpdatesService(
    k8sProvider,
    k8sWorkloads,
    dockerClient,
    dockerService,
  );
  const liveConnections = new LiveConnectionsService(runner);
  const systemMapService = new SystemMapService({
    workloads: k8sWorkloads,
    dependencies: k8sDependencies,
    configNet: k8sConfigNet,
    connections: liveConnections,
    systemd: systemdService,
    network: networkSecurityService,
    cloudflare: cloudflareApiService,
    backups: backupService,
    garage: garageServers,
    metrics: metricsCollector,
    isDatabaseConnected: () => mongo.isConnected(),
    panel: {
      service: env.PANEL_SERVICE_NAME,
      port: env.PORT,
      aud: env.CF_ACCESS_AUD || undefined,
      origin: env.PUBLIC_ORIGIN || undefined,
      requiresLogin: env.NODE_ENV === 'production' || !env.DEV_AUTH_BYPASS,
    },
  });
  resetOciOnDbChange = () => ociCostService.clearCache();
  resetMinecraftOnDbChange = () => minecraftService.clearCache();
  const alertsService = new AlertsService({
    mongo,
    vault: encryptedSettings,
    metrics: metricsCollector,
    healthChecks: healthCheckService,
    cloudflare: cloudflareMonitor,
    systemd: systemdService,
    k8sWorkloads,
    networkSecurity: networkSecurityService,
    hostSystem: hostSystemService,
    disk: diskService,
    docker: dockerService,
    oci: ociCostService,
    audit,
  });
  healthCheckService.setMaintenanceProvider(() => alertsService.getActivePublicMaintenance());
  const panelConfigTransfer = new PanelConfigTransferService({
    vault: encryptedSettings,
    preferences: panelPreferences,
    healthChecks: healthCheckService,
    alerts: alertsService,
    webhooks: deployWebhooksService,
    snippets,
  });
  const overviewLayoutService = new OverviewLayoutService(mongo);
  const sidebarLayoutService = new SidebarLayoutService(mongo);
  const appearanceService = new AppearanceService(mongo);

  // Rotas públicas de liveness, status page (opt-in), webhooks assinados e autenticação local (AUTH_MODE=local)
  await registerHealthRoutes(app);
  await registerPublicStatusRoutes(app, { healthChecks: healthCheckService });
  await registerPublicWebhookRoutes(app, { webhooks: deployWebhooksService });

  const originGuard = createOriginGuard(env);
  await app.register(async (publicAuthApp) => {
    publicAuthApp.addHook('onRequest', originGuard);
    await registerPublicAuthRoutes(publicAuthApp, {
      env,
      sudoPin,
      allowedEmails: allowedEmailsService,
      localAuth,
      audit,
    });
  });

  // Rotas autenticadas da API
  const authenticate = createAuthMiddleware(env, cfJwt, sudoPin, allowedEmailsService, localAuth);

  await app.register(async (protectedApp) => {
    protectedApp.addHook('onRequest', originGuard);
    protectedApp.addHook('onRequest', authenticate);

    await registerAuthRoutes(protectedApp, {
      env,
      sudoPin,
      allowedEmails: allowedEmailsService,
      localAuth,
      cloudflareApi: cloudflareApiService,
      audit,
    });
    await registerSystemRoutes(protectedApp, {
      systemStatus,
      preferences: panelPreferences,
      panelDatabase,
      configTransfer: panelConfigTransfer,
      overviewLayout: overviewLayoutService,
      sidebarLayout: sidebarLayoutService,
      appearance: appearanceService,
      audit,
    });
    await registerMetricsRoutes(protectedApp, {
      collector: metricsCollector,
      processes: processService,
      k8sWorkloads,
    });
    await registerMetricsStreamWs(protectedApp, metricsCollector);
    await registerMonitoringRoutes(protectedApp, {
      disk: diskService,
      cloudflare: cloudflareMonitor,
      cloudflareApi: cloudflareApiService,
      healthChecks: healthCheckService,
      audit,
      env,
    });
    await registerAlertsRoutes(protectedApp, {
      alerts: alertsService,
      audit,
    });
    await registerImageUpdatesRoutes(protectedApp, {
      imageUpdates: imageUpdatesService,
      audit,
    });
    await registerOciRoutes(protectedApp, {
      oci: ociCostService,
      audit,
    });
    await registerLogsRoutes(protectedApp, {
      logExplorer: logExplorerService,
    });
    await registerMapRoutes(protectedApp, {
      map: systemMapService,
    });
    await registerBackupsRoutes(protectedApp, {
      backups: backupService,
      audit,
    });
    await registerBucketsRoutes(protectedApp, {
      buckets: bucketsService,
      audit,
    });
    await registerGarageRoutes(protectedApp, {
      garage: garageServers,
      audit,
    });
    await registerS3AccountsRoutes(protectedApp, {
      accounts: s3AccountsService,
      audit,
    });
    await registerDatabasesRoutes(protectedApp, {
      databases: databaseService,
      audit,
    });
    await registerHostRoutes(protectedApp, {
      processes: processService,
      systemd: systemdService,
      cron: cronService,
      packagesPower: packagesPowerService,
      networkSecurity: networkSecurityService,
      hostSystem: hostSystemService,
      audit,
    });
    await registerProxyRoutes(protectedApp, {
      reverseProxy: reverseProxyService,
      audit,
    });
    await registerGitRoutes(protectedApp, {
      gitRepos: gitReposService,
      webhooks: deployWebhooksService,
      audit,
    });
    await registerHostJournalWs(protectedApp);
    await registerHostPackagesWs(protectedApp, { audit });
    await registerK8sRoutes(protectedApp, {
      cluster: k8sCluster,
      workloads: k8sWorkloads,
      configNet: k8sConfigNet,
      yaml: k8sYaml,
      dependencies: k8sDependencies,
      start: k8sStart,
      audit,
      repoRoot: env.repoRoot,
      kubeconfigPath: env.KUBECONFIG_PATH,
    });
    await registerDockerRoutes(protectedApp, {
      docker: dockerService,
      compose: dockerComposeService,
      audit,
    });
    await registerFilesRoutes(protectedApp, { files: fileManager, audit });
    await registerAppsRoutes(protectedApp, {
      minecraft: minecraftService,
      projects: projectsService,
      audit,
    });
    await registerDeployRoutes(protectedApp, {
      catalog: appCatalogService,
      deploy: guidedDeployService,
      audit,
    });
    await registerHostTerminalWs(protectedApp, {
      ptyManager,
      audit,
      aplicacoesRoot: env.APLICACOES_ROOT,
    });
    await registerFilesTailWs(protectedApp, {
      aplicacoesRoot: env.APLICACOES_ROOT,
      repoRoot: env.repoRoot,
      audit,
    });
    await registerK8sExecWs(protectedApp, { provider: k8sProvider, audit });
    await registerK8sLogsWs(protectedApp, { provider: k8sProvider });
    await registerDockerExecWs(protectedApp, { client: dockerClient, audit });
    await registerDockerLogsWs(protectedApp, { client: dockerClient });
    await registerAuditRoutes(protectedApp, audit);
    await registerSnippetsRoutes(protectedApp, snippets, audit);
  });

  // Em produção (ou quando dist do frontend existir), serve a SPA React compilada
  const webDistDir = path.resolve(env.repoRoot, 'apps/web/dist');
  if (fs.existsSync(webDistDir)) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler((request, reply) => {
      const pathname = request.url.split('?')[0] ?? '';
      const isStaticAssetPath =
        pathname.startsWith('/assets/') ||
        /\.(?:js|mjs|css|map|png|jpg|jpeg|svg|ico|webp|woff2?|json|webmanifest|md|txt)$/i.test(pathname);
      if (
        pathname === '/api' ||
        pathname.startsWith('/api/') ||
        isStaticAssetPath ||
        (request.method !== 'GET' && request.method !== 'HEAD')
      ) {
        void reply.status(404).send({ code: 'NOT_FOUND', message: 'Endpoint não encontrado.' });
        return;
      }
      void reply.sendFile('index.html');
    });
  }

  return {
    app,
    mongo,
    metricsCollector,
    healthCheckService,
    alertsService,
    backupService,
    ptyManager,
    sudoPin,
    bootstrapLocalAuth,
  };
}
