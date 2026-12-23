import type {
  BackupPolicy,
  CloudflareAccessApp,
  CloudflareTunnelRoute,
  HostMetricSnapshot,
  K8sIngress,
  K8sPod,
  K8sPvc,
  K8sWorkload,
  SystemdUnit,
} from '@vmcontrol/shared';
import type { WorkloadLinks } from '../k8s/k8s-dependency.service.js';
import type { LiveConnection } from './live-connections.service.js';

export interface MapBucket {
  server: string;
  id: string;
  name: string;
  objects: number;
  bytes: number;
  isPublic: boolean;
}

export interface MapSources {
  now: Date;
  hostname?: string;
  panel: { service: string; port: number; databaseConnected: boolean; requiresLogin: boolean };
  systemNamespaces: ReadonlySet<string>;
  workloads: K8sWorkload[] | null;
  pods: K8sPod[] | null;
  claims: K8sPvc[] | null;
  ingresses: K8sIngress[] | null;
  links: WorkloadLinks[] | null;
  connections: LiveConnection[] | null;
  units: SystemdUnit[] | null;
  isHostFirewallOn: boolean | null;
  openPorts: string[] | null;
  routes: CloudflareTunnelRoute[] | null;
  accessApps: CloudflareAccessApp[] | null;
  backupProvider: string | null;
  backupPolicies: BackupPolicy[] | null;
  backupMadeAt: Date | null;
  buckets: MapBucket[] | null;
  metrics: HostMetricSnapshot | null;
  unavailable: string[];
}
