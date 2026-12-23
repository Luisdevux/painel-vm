import { QueryClient } from '@tanstack/react-query';
import { ApiClientError } from '@/core/api/api-client';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (failureCount >= 1) return false;
        // Nunca repete erros determinísticos (4xx, PIN cancelado, upstream 502/503/504)
        if (
          error instanceof ApiClientError &&
          ((error.status >= 400 && error.status < 500) ||
            error.status === 502 ||
            error.status === 503 ||
            error.status === 504)
        ) {
          return false;
        }
        return true;
      },
      refetchOnWindowFocus: false,
      staleTime: 4_000,
    },
  },
});

export const queryKeys = {
  auth: {
    session: ['auth', 'session'] as const,
    localStatus: ['auth', 'local-status'] as const,
    allowedEmails: ['auth', 'allowed-emails'] as const,
  },
  system: {
    status: ['system', 'status'] as const,
    preferences: ['system', 'preferences'] as const,
    database: ['system', 'database'] as const,
    overviewLayout: ['system', 'overview-layout'] as const,
    sidebarLayout: ['system', 'sidebar-layout'] as const,
    appearance: ['system', 'appearance'] as const,
  },
  metrics: {
    latest: ['metrics', 'latest'] as const,
    history: (range: string) => ['metrics', 'history', range] as const,
    topConsumers: ['metrics', 'top-consumers'] as const,
  },
  monitoring: {
    disk: ['monitoring', 'disk'] as const,
    cloudflare: ['monitoring', 'cloudflare'] as const,
    cloudflareApiConfig: ['monitoring', 'cloudflare', 'api-config'] as const,
    cloudflareRoutes: ['monitoring', 'cloudflare', 'routes'] as const,
    cloudflareDns: ['monitoring', 'cloudflare', 'dns'] as const,
    cloudflareAnalytics: (range: string) =>
      ['monitoring', 'cloudflare', 'analytics', range] as const,
    cloudflareZoneSettings: ['monitoring', 'cloudflare', 'zone-settings'] as const,
    cloudflareAccessApps: ['monitoring', 'cloudflare', 'access-apps'] as const,
    cloudflareFirewallRules: ['monitoring', 'cloudflare', 'firewall-rules'] as const,
    healthChecks: ['monitoring', 'health-checks'] as const,
    healthCheckHistory: (id: string, range: string) =>
      ['monitoring', 'health-checks', id, range] as const,
    statusPageConfig: ['monitoring', 'status-page', 'config'] as const,
    statusPageContext: ['monitoring', 'status-page', 'context'] as const,
    alerts: ['monitoring', 'alerts'] as const,
    imageUpdates: (includeSystem: boolean) =>
      ['monitoring', 'image-updates', includeSystem] as const,
    logSources: ['monitoring', 'logs', 'sources'] as const,
  },
  map: ['map'] as const,
  backups: {
    overview: ['backups', 'overview'] as const,
    remote: ['backups', 'remote'] as const,
  },
  buckets: {
    connections: ['buckets', 'connections'] as const,
    objects: (connectionId: string, prefix: string) =>
      ['buckets', 'objects', connectionId, prefix] as const,
    head: (connectionId: string, key: string) =>
      ['buckets', 'head', connectionId, key] as const,
  },
  garage: {
    servers: ['garage', 'servers'] as const,
    overview: (id: string) => ['garage', 'overview', id] as const,
  },
  s3Accounts: {
    all: ['s3-accounts'] as const,
    buckets: (id: string) => ['s3-accounts', id, 'buckets'] as const,
  },
  databases: {
    instances: ['databases', 'instances'] as const,
    inspect: (id: string) => ['databases', 'inspect', id] as const,
    model: (id: string, db: string) => ['databases', 'model', id, db] as const,
  },
  host: {
    processes: ['host', 'processes'] as const,
    services: ['host', 'services'] as const,
    journal: (unit: string, priority: string, lines: number) =>
      ['host', 'journal', unit, priority, lines] as const,
    cron: ['host', 'cron'] as const,
    packages: ['host', 'packages'] as const,
    network: ['host', 'network'] as const,
    intrusions: ['host', 'intrusions'] as const,
    sshIdentity: ['host', 'ssh-identity'] as const,
    securityPosture: ['host', 'security-posture'] as const,
    systemInfo: ['host', 'system-info'] as const,
    dmesg: (onlyErrors: boolean) => ['host', 'dmesg', onlyErrors] as const,
    proxyOverview: ['host', 'proxy', 'overview'] as const,
    proxyFile: (engine: string, filePath: string) =>
      ['host', 'proxy', 'file', engine, filePath] as const,
    gitRepos: ['host', 'git', 'repos'] as const,
    gitRepoDetails: (name: string) => ['host', 'git', 'repo', name] as const,
    gitWebhooks: ['host', 'git', 'webhooks'] as const,
    selfUpdate: ['host', 'self-update'] as const,
  },
  k8s: {
    overview: ['k8s', 'overview'] as const,
    insights: ['k8s', 'insights'] as const,
    events: (ns: string) => ['k8s', 'events', ns] as const,
    workloads: (ns: string) => ['k8s', 'workloads', ns] as const,
    jobs: (ns: string) => ['k8s', 'jobs', ns] as const,
    revisions: (ns: string, name: string) => ['k8s', 'revisions', ns, name] as const,
    pods: (ns: string) => ['k8s', 'pods', ns] as const,
    podDescribe: (ns: string, name: string) => ['k8s', 'pod-describe', ns, name] as const,
    services: (ns: string) => ['k8s', 'services', ns] as const,
    ingresses: (ns: string) => ['k8s', 'ingresses', ns] as const,
    configMaps: (ns: string) => ['k8s', 'configmaps', ns] as const,
    secrets: (ns: string) => ['k8s', 'secrets', ns] as const,
    pvcs: (ns: string) => ['k8s', 'pvcs', ns] as const,
  },
  docker: {
    overview: ['docker', 'overview'] as const,
    containers: ['docker', 'containers'] as const,
    inspect: (id: string) => ['docker', 'inspect', id] as const,
    images: ['docker', 'images'] as const,
    volumes: ['docker', 'volumes'] as const,
    networks: ['docker', 'networks'] as const,
    stacks: ['docker', 'stacks'] as const,
    templates: ['docker', 'templates'] as const,
  },
  files: {
    list: (path: string, rootMode: boolean) => ['files', 'list', path, rootMode] as const,
    read: (path: string, rootMode: boolean) => ['files', 'read', path, rootMode] as const,
  },
  apps: {
    projects: ['apps', 'projects'] as const,
    minecraftStatus: ['apps', 'minecraft', 'status'] as const,
    minecraftPing: ['apps', 'minecraft', 'ping'] as const,
    minecraftPlayers: ['apps', 'minecraft', 'players'] as const,
    minecraftMods: ['apps', 'minecraft', 'mods'] as const,
    minecraftProperties: ['apps', 'minecraft', 'properties'] as const,
    minecraftJson: (fileName: string) => ['apps', 'minecraft', 'json', fileName] as const,
    minecraftBackups: ['apps', 'minecraft', 'backups'] as const,
    minecraftCrashReports: ['apps', 'minecraft', 'crash-reports'] as const,
    minecraftWorlds: ['apps', 'minecraft', 'worlds'] as const,
    minecraftJvm: ['apps', 'minecraft', 'jvm'] as const,
  },
  deploy: {
    catalog: ['deploy', 'catalog'] as const,
    managedApps: ['deploy', 'apps'] as const,
  },
  audit: {
    list: (params: Record<string, unknown> | number) => ['audit', 'list', params] as const,
  },
  snippets: {
    list: ['snippets', 'list'] as const,
  },
  oci: {
    config: ['oci', 'config'] as const,
    summary: ['oci', 'summary'] as const,
    costs: (range: string) => ['oci', 'costs', range] as const,
  },
};
