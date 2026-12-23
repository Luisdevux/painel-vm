import os from 'node:os';
import type { SystemMap } from '@vmcontrol/shared';
import { PROTECTED_SYSTEM_NAMESPACES } from '../../domain/policies/k8s-validators.js';
import type { BackupService } from '../backups/backup.service.js';
import type { NetworkSecurityService } from '../host/network-security.service.js';
import type { SystemdService } from '../host/systemd.service.js';
import type { K8sConfigNetworkService } from '../k8s/k8s-config-network.service.js';
import type { K8sDependencyService } from '../k8s/k8s-dependency.service.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';
import type { MetricsCollector } from '../metrics/metrics.collector.js';
import type { CloudflareApiService } from '../monitoring/cloudflare-api.service.js';
import type { GarageServersService } from '../storage/garage-servers.service.js';
import type { LiveConnectionsService } from './live-connections.service.js';
import { buildSystemMap } from './map-builder.js';
import type { MapBucket } from './map-sources.js';

const CACHE_MS = 20_000;
const SOURCE_TIMEOUT_MS = 12_000;

const isLocalAddress = (address: string) => /^(127\.|\[?::1\]?$|localhost)/.test(address);

export interface SystemMapDeps {
  workloads: Pick<K8sWorkloadService, 'listWorkloads' | 'listPods'>;
  dependencies: Pick<K8sDependencyService, 'topology'>;
  configNet: Pick<K8sConfigNetworkService, 'listPvcs' | 'listIngresses'>;
  connections: Pick<LiveConnectionsService, 'list'>;
  systemd: Pick<SystemdService, 'listUnits'>;
  network: Pick<NetworkSecurityService, 'getOverview'>;
  cloudflare: Pick<CloudflareApiService, 'getTunnelRoutes' | 'listAccessApps'>;
  backups: Pick<BackupService, 'getOverview'>;
  garage?: Pick<GarageServersService, 'list' | 'get'>;
  metrics: Pick<MetricsCollector, 'getLatest'>;
  isDatabaseConnected: () => boolean;
  panel: { service: string; port: number; aud?: string; origin?: string; requiresLogin: boolean };
}

export class SystemMapService {
  private cached: { at: number; map: SystemMap } | null = null;
  private building: Promise<SystemMap> | null = null;

  constructor(private readonly deps: SystemMapDeps) {}

  async getMap(): Promise<SystemMap> {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.map;
    this.building ??= this.build().finally(() => {
      this.building = null;
    });
    return this.building;
  }

  private async build(): Promise<SystemMap> {
    const { deps } = this;
    const unavailable = new Set<string>();
    const read = async <T>(source: string, load: () => Promise<T>): Promise<T | null> => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('tempo esgotado')), SOURCE_TIMEOUT_MS);
      });
      try {
        return await Promise.race([load(), timeout]);
      } catch {
        unavailable.add(source);
        return null;
      } finally {
        clearTimeout(timer);
      }
    };

    const [cluster, host, cloudflare, data] = await Promise.all([
      Promise.all([
        read('Kubernetes', () => deps.workloads.listWorkloads()),
        read('Kubernetes', () => deps.workloads.listPods()),
        read('Kubernetes', () => deps.configNet.listPvcs()),
        read('Kubernetes', () => deps.configNet.listIngresses()),
        read('Kubernetes', () => deps.dependencies.topology()),
        read('Conexões abertas', () => deps.connections.list()),
      ]),
      Promise.all([
        read('Serviços do sistema', () => deps.systemd.listUnits()),
        read('Firewall', () => deps.network.getOverview()),
        read('Métricas', () => deps.metrics.getLatest()),
      ]),
      Promise.all([
        read('Cloudflare', () => deps.cloudflare.getTunnelRoutes()),
        read('Cloudflare', () => deps.cloudflare.listAccessApps(deps.panel.aud, deps.panel.origin)),
      ]),
      Promise.all([
        read('Backups', () => deps.backups.getOverview()),
        deps.garage ? read('Garage', () => this.readBuckets()) : Promise.resolve(null),
      ]),
    ]);
    const [workloads, pods, claims, ingresses, links, connections] = cluster;
    const [units, network, metrics] = host;
    const [routes, access] = cloudflare;
    const [backups, buckets] = data;
    const ports = (network?.ports ?? [])
      .filter((p) => p.protocol.startsWith('tcp') && !isLocalAddress(p.localAddress))
      .map((p) => p.localPort);

    const lastRunTimestamps = (backups?.policies ?? [])
      .map((p) => (p.lastRunAt ? Date.parse(p.lastRunAt) : Number.NaN))
      .filter((ts) => Number.isFinite(ts));
    const backupMadeAt =
      lastRunTimestamps.length > 0 ? new Date(Math.max(...lastRunTimestamps)) : null;

    const map = buildSystemMap({
      now: new Date(),
      hostname: os.hostname(),
      panel: {
        service: deps.panel.service,
        port: deps.panel.port,
        requiresLogin: deps.panel.requiresLogin,
        databaseConnected: deps.isDatabaseConnected(),
      },
      systemNamespaces: PROTECTED_SYSTEM_NAMESPACES,
      workloads,
      pods,
      claims,
      ingresses,
      links,
      connections,
      units: units?.length ? units : null,
      isHostFirewallOn: network?.ufw.available ? network.ufw.active : null,
      openPorts: ports.length ? [...new Set(ports)].sort((a, b) => Number(a) - Number(b)) : null,
      routes: routes?.configured ? routes.routes : null,
      accessApps: access?.configured && !access.permissionError ? access.apps : null,
      backupProvider: backups?.s3.configured ? backups.s3.provider : null,
      backupPolicies: backups?.policies ?? null,
      backupMadeAt,
      buckets,
      metrics,
      unavailable: [...unavailable],
    });
    this.cached = { at: Date.now(), map };
    return map;
  }

  private async readBuckets(): Promise<MapBucket[]> {
    if (!this.deps.garage) return [];
    const servers = await this.deps.garage.list();
    const lists = await Promise.all(
      servers
        .filter((server) => server.local)
        .map(async (server) => {
          const overview = await (await this.deps.garage!.get(server.id)).overview();
          return overview.buckets.map((b) => ({
            server: server.name,
            id: b.id,
            name: b.name,
            objects: b.objects,
            bytes: b.bytes,
            isPublic: b.websiteAccess && b.publicHosts.length > 0,
          }));
        }),
    );
    return lists.flat();
  }
}
