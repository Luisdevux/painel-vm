import type {
  V1ConfigMap,
  V1DaemonSet,
  V1Deployment,
  V1Ingress,
  V1NetworkPolicy,
  V1Pod,
  V1PodSpec,
  V1Secret,
  V1Service,
  V1StatefulSet,
} from '@kubernetes/client-node';
import type {
  K8sDependency,
  K8sMissingResource,
  K8sStartPlan,
  K8sWorkloadRef,
} from '@vmcontrol/shared';
import { NotFoundError } from '../../domain/errors/app-error.js';
import {
  extractHosts,
  isDataServiceImage,
  keyPointsToBackend,
} from '../../domain/policies/workload-hosts.js';
import { normalizeK8sError, type K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

/** Para dependências não visíveis no YAML: `vmcontrol.io/depends-on: "redis, statefulset/postgres"`. */
export const DEPENDS_ON_ANNOTATION = 'vmcontrol.io/depends-on';

interface WorkloadNode extends K8sWorkloadRef {
  desired: number;
  ready: number;
  dependsOn: string;
  labels: Record<string, string>;
  spec: V1PodSpec;
}

interface Cluster {
  workloads: WorkloadNode[];
  services: V1Service[];
  ingresses: V1Ingress[];
}

interface NamespaceData {
  secrets: Map<string, V1Secret>;
  configMaps: Map<string, V1ConfigMap>;
  pvcs: Set<string>;
}

interface Setting {
  key: string;
  value: string;
}

export interface WorkloadLinks extends K8sWorkloadRef {
  isDataService: boolean;
  services: Array<{ name: string; ports: number[]; clusterIp: string | null }>;
  claims: string[];
  dependencies: Array<{ ref: K8sWorkloadRef; foundIn: string[] }>;
  allowedClients: string[] | null;
  hasInlineToken: boolean;
  isInBackup: boolean;
}

export const workloadId = (w: K8sWorkloadRef) => `${w.namespace}/${w.kind}/${w.name}`;

function toNode(
  kind: K8sWorkloadRef['kind'],
  item: V1Deployment | V1StatefulSet | V1DaemonSet,
  desired: number,
  ready: number,
): WorkloadNode {
  return {
    kind,
    namespace: item.metadata?.namespace ?? 'default',
    name: item.metadata?.name ?? 'unknown',
    desired,
    ready,
    dependsOn: item.metadata?.annotations?.[DEPENDS_ON_ANNOTATION] ?? '',
    labels: item.spec?.template?.metadata?.labels ?? {},
    spec: item.spec?.template?.spec ?? { containers: [] },
  };
}

export class K8sDependencyService {
  constructor(private readonly provider: K8sClientProvider) {}

  async plan(target: K8sWorkloadRef): Promise<K8sStartPlan> {
    if (!this.provider.isAvailable()) {
      return { dependencies: [], missing: [] };
    }
    try {
      const cluster = await this.loadCluster();
      const root = cluster.workloads.find((w) => workloadId(w) === workloadId(target));
      if (!root) {
        throw new NotFoundError(`${target.kind}/${target.name} não existe em ${target.namespace}.`);
      }

      const namespaces = new Map<string, Promise<NamespaceData>>();
      const load = (ns: string) => {
        const cached = namespaces.get(ns);
        if (cached) return cached;
        const pending = this.loadNamespace(ns);
        namespaces.set(ns, pending);
        return pending;
      };

      const dependencies: K8sDependency[] = [];
      const missing = new Map<string, K8sMissingResource>();
      const visited = new Set([workloadId(root)]);

      const visit = async (node: WorkloadNode): Promise<void> => {
        const data = await load(node.namespace);
        for (const item of findMissing(node, data)) {
          missing.set(`${item.kind}/${item.namespace}/${item.name}`, item);
        }

        for (const [dep, keys] of findDependencies(node, data, cluster)) {
          if (visited.has(workloadId(dep))) continue;
          visited.add(workloadId(dep));
          const isReady = dep.desired > 0 && dep.ready >= dep.desired;
          await visit(dep);
          if (isReady || (dep.kind === 'daemonset' && dep.desired === 0)) continue;
          dependencies.push({
            kind: dep.kind,
            namespace: dep.namespace,
            name: dep.name,
            state: dep.desired > 0 ? 'unhealthy' : 'stopped',
            desiredReplicas: dep.desired,
            readyReplicas: dep.ready,
            foundIn: [...keys],
            requiredBy: node.name,
          });
        }
      };
      await visit(root);

      return { dependencies, missing: [...missing.values()] };
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao conferir dependências');
    }
  }

  async topology(): Promise<WorkloadLinks[]> {
    if (!this.provider.isAvailable()) return [];
    try {
      const { networking } = this.provider.requireClients();
      const [cluster, policies] = await Promise.all([
        this.loadCluster(),
        networking.listNetworkPolicyForAllNamespaces(),
      ]);
      const names = [...new Set(cluster.workloads.map((w) => w.namespace))];
      const data = new Map(
        await Promise.all(names.map(async (ns) => [ns, await this.loadNamespace(ns)] as const)),
      );

      return cluster.workloads.map((node) => ({
        kind: node.kind,
        namespace: node.namespace,
        name: node.name,
        isDataService: node.spec.containers.some((c) => isDataServiceImage(c.image ?? '')),
        services: cluster.services
          .filter(
            (s) =>
              s.metadata?.namespace === node.namespace &&
              matchesSelector(s.spec?.selector ?? {}, node.labels),
          )
          .map((s) => ({
            name: s.metadata?.name ?? '',
            ports: (s.spec?.ports ?? []).map((p) => p.port),
            clusterIp: s.spec?.clusterIP ?? null,
          })),
        claims: (node.spec.volumes ?? []).flatMap((v) => v.persistentVolumeClaim?.claimName ?? []),
        dependencies: [...findDependencies(node, data.get(node.namespace)!, cluster)].map(
          ([dep, keys]) => ({
            ref: { kind: dep.kind, namespace: dep.namespace, name: dep.name },
            foundIn: [...keys],
          }),
        ),
        allowedClients: findAllowedClients(node, policies.items ?? [], cluster.workloads),
        hasInlineToken: node.spec.containers.some((c) =>
          hasInlineToken([...(c.command ?? []), ...(c.args ?? [])]),
        ),
        isInBackup: false,
      }));
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao ler as ligações do cluster');
    }
  }

  async readiness(ref: K8sWorkloadRef): Promise<{ ready: boolean; problem: string | null }> {
    const { apps, core } = this.provider.requireClients();
    const where = { namespace: ref.namespace, name: ref.name };
    let node: WorkloadNode;
    if (ref.kind === 'deployment') {
      const d = await apps.readNamespacedDeployment(where);
      node = toNode('deployment', d, d.spec?.replicas ?? 1, d.status?.readyReplicas ?? 0);
    } else if (ref.kind === 'statefulset') {
      const s = await apps.readNamespacedStatefulSet(where);
      node = toNode('statefulset', s, s.spec?.replicas ?? 1, s.status?.readyReplicas ?? 0);
    } else {
      const d = await apps.readNamespacedDaemonSet(where);
      node = toNode('daemonset', d, d.status?.desiredNumberScheduled ?? 0, d.status?.numberReady ?? 0);
    }
    if (node.desired > 0 && node.ready >= node.desired) return { ready: true, problem: null };

    const pods = await core.listNamespacedPod({ namespace: ref.namespace });
    const own = (pods.items ?? []).filter((p) => matchesSelector(node.labels, p.metadata?.labels ?? {}));
    return { ready: false, problem: own.map(podProblem).find(Boolean) ?? null };
  }

  async createDisk(namespace: string, name: string, sizeGi: number): Promise<void> {
    const { core } = this.provider.requireClients();
    try {
      await core.createNamespacedPersistentVolumeClaim({
        namespace,
        body: {
          apiVersion: 'v1',
          kind: 'PersistentVolumeClaim',
          metadata: { name, namespace },
          spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: `${sizeGi}Gi` } } },
        },
      });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao criar o disco ${name}`);
    }
  }

  private async loadCluster(): Promise<Cluster> {
    const { apps, core, networking } = this.provider.requireClients();
    const [deployments, statefulSets, daemonSets, services, ingresses] = await Promise.all([
      apps.listDeploymentForAllNamespaces(),
      apps.listStatefulSetForAllNamespaces(),
      apps.listDaemonSetForAllNamespaces(),
      core.listServiceForAllNamespaces(),
      networking.listIngressForAllNamespaces(),
    ]);
    return {
      workloads: [
        ...(deployments.items ?? []).map((d) =>
          toNode('deployment', d, d.spec?.replicas ?? 1, d.status?.readyReplicas ?? 0),
        ),
        ...(statefulSets.items ?? []).map((s) =>
          toNode('statefulset', s, s.spec?.replicas ?? 1, s.status?.readyReplicas ?? 0),
        ),
        ...(daemonSets.items ?? []).map((d) =>
          toNode('daemonset', d, d.status?.desiredNumberScheduled ?? 0, d.status?.numberReady ?? 0),
        ),
      ],
      services: services.items ?? [],
      ingresses: ingresses.items ?? [],
    };
  }

  private async loadNamespace(namespace: string): Promise<NamespaceData> {
    const { core } = this.provider.requireClients();
    const [secrets, configMaps, pvcs] = await Promise.all([
      core.listNamespacedSecret({ namespace }),
      core.listNamespacedConfigMap({ namespace }),
      core.listNamespacedPersistentVolumeClaim({ namespace }),
    ]);
    return {
      secrets: new Map((secrets.items ?? []).map((s) => [s.metadata?.name ?? '', s])),
      configMaps: new Map((configMaps.items ?? []).map((c) => [c.metadata?.name ?? '', c])),
      pvcs: new Set((pvcs.items ?? []).map((p) => p.metadata?.name ?? '')),
    };
  }
}

function matchesSelector(selector: Record<string, string>, labels: Record<string, string>): boolean {
  const entries = Object.entries(selector);
  return entries.length > 0 && entries.every(([k, v]) => labels[k] === v);
}

function findAllowedClients(
  node: WorkloadNode,
  policies: V1NetworkPolicy[],
  workloads: WorkloadNode[],
): string[] | null {
  const own = policies.filter((p) => {
    const selector = p.spec?.podSelector?.matchLabels ?? {};
    const blocksEntry = p.spec?.policyTypes?.includes('Ingress') ?? true;
    const coversNode = Object.keys(selector).length === 0 || matchesSelector(selector, node.labels);
    return p.metadata?.namespace === node.namespace && blocksEntry && coversNode;
  });
  if (own.length === 0) return null;

  const clients = new Set<string>();
  for (const peer of own.flatMap((p) => p.spec?.ingress ?? []).flatMap((rule) => rule._from ?? [])) {
    if (peer.ipBlock) clients.add('o próprio host');
    const { matchLabels = {}, matchExpressions = [] } = peer.podSelector ?? {};
    for (const w of workloads) {
      const inExpressions =
        matchExpressions.length > 0 &&
        matchExpressions.every(
          (e) => e.operator === 'In' && e.values?.includes(w.labels[e.key] ?? ''),
        );
      const matches =
        Object.keys(matchLabels).length > 0
          ? matchesSelector(matchLabels, w.labels)
          : inExpressions;
      if (w.namespace === node.namespace && matches) clients.add(w.name);
    }
  }
  return [...clients];
}

function hasInlineToken(args: string[]): boolean {
  return args.some((arg, i) => {
    const value = arg === '--token' ? args[i + 1] : /^--token=(.+)$/.exec(arg)?.[1];
    return Boolean(value) && !value!.startsWith('$');
  });
}

function podProblem(pod: V1Pod): string | null {
  const unscheduled = pod.status?.conditions?.find(
    (c) => c.type === 'PodScheduled' && c.status === 'False',
  );
  if (unscheduled?.message) return unscheduled.message;
  for (const status of pod.status?.containerStatuses ?? []) {
    const waiting = status.state?.waiting;
    if (waiting?.reason && waiting.reason !== 'ContainerCreating') return waiting.reason;
  }
  return null;
}

const allContainers = (spec: V1PodSpec) => [...(spec.initContainers ?? []), ...spec.containers];

function secretEntries(secret?: V1Secret): Setting[] {
  return Object.entries(secret?.data ?? {}).map(([key, value]) => ({
    key,
    value: Buffer.from(value, 'base64').toString('utf8'),
  }));
}

const configEntries = (configMap?: V1ConfigMap): Setting[] =>
  Object.entries(configMap?.data ?? {}).map(([key, value]) => ({ key, value }));

function collectSettings({ spec }: WorkloadNode, data: NamespaceData): Setting[] {
  const settings: Setting[] = [];
  const isDataService =
    spec.containers.length > 0 && spec.containers.every((c) => isDataServiceImage(c.image ?? ''));

  for (const c of allContainers(spec)) {
    const script = [...(c.command ?? []), ...(c.args ?? [])].join(' ');
    if (script) settings.push({ key: 'comando de início', value: script });

    if (!isDataService) {
      for (const from of c.envFrom ?? []) {
        if (from.secretRef?.name) settings.push(...secretEntries(data.secrets.get(from.secretRef.name)));
        if (from.configMapRef?.name) settings.push(...configEntries(data.configMaps.get(from.configMapRef.name)));
      }
    }
    for (const env of c.env ?? []) {
      const secretRef = env.valueFrom?.secretKeyRef;
      const configRef = env.valueFrom?.configMapKeyRef;
      const value = secretRef?.name
        ? secretEntries(data.secrets.get(secretRef.name)).find((e) => e.key === secretRef.key)?.value
        : configRef?.name
          ? data.configMaps.get(configRef.name)?.data?.[configRef.key]
          : env.value;
      if (value) settings.push({ key: env.name, value });
    }
  }

  if (!isDataService) {
    for (const volume of spec.volumes ?? []) {
      if (volume.configMap?.name) settings.push(...configEntries(data.configMaps.get(volume.configMap.name)));
      if (volume.secret?.secretName) settings.push(...secretEntries(data.secrets.get(volume.secret.secretName)));
    }
  }
  return settings;
}

function findService(host: string, namespace: string, services: V1Service[]): V1Service | undefined {
  const byIp = services.find((s) => s.spec?.clusterIP === host);
  if (byIp) return byIp;
  const find = (name?: string, ns = namespace) =>
    services.find((s) => s.metadata?.name === name && s.metadata?.namespace === ns);

  const parts = host.split('.');
  const svcIndex = parts.indexOf('svc');
  if (svcIndex >= 2) return find(parts[svcIndex - 2], parts[svcIndex - 1]);
  if (parts.length === 1) return find(parts[0]);
  if (parts.length === 2) return find(parts[0], parts[1]) ?? (/-\d+$/.test(parts[0]!) ? find(parts[1]) : undefined);
  if (parts.length === 3 && /-\d+$/.test(parts[0]!)) return find(parts[1], parts[2]);
  return undefined;
}

function findIngressService(host: string, { ingresses, services }: Cluster): V1Service[] {
  return ingresses.flatMap((ingress) =>
    (ingress.spec?.rules ?? [])
      .filter((rule) => rule.host?.toLowerCase() === host)
      .flatMap((rule) => rule.http?.paths ?? [])
      .flatMap((p) =>
        services.filter(
          (s) =>
            s.metadata?.namespace === ingress.metadata?.namespace &&
            s.metadata?.name === p.backend.service?.name,
        ),
      ),
  );
}

function findDependencies(
  node: WorkloadNode,
  data: NamespaceData,
  cluster: Cluster,
): Map<WorkloadNode, Set<string>> {
  const found = new Map<WorkloadNode, Set<string>>();
  const add = (dep: WorkloadNode, key: string) => {
    if (workloadId(dep) === workloadId(node)) return;
    found.set(dep, (found.get(dep) ?? new Set()).add(key));
  };
  const addService = (service: V1Service, key: string) => {
    const selector = service.spec?.selector ?? {};
    for (const w of cluster.workloads) {
      if (w.namespace === service.metadata?.namespace && matchesSelector(selector, w.labels)) {
        add(w, key);
      }
    }
  };

  for (const { key, value } of collectSettings(node, data)) {
    for (const ref of extractHosts(key, value)) {
      const service = findService(ref.host, node.namespace, cluster.services);
      if (service) {
        const ports = service.spec?.ports ?? [];
        if (!ref.needsPortMatch || ports.some((p) => p.port === ref.port)) addService(service, key);
      } else if (keyPointsToBackend(key)) {
        for (const s of findIngressService(ref.host, cluster)) addService(s, key);
      }
    }
  }

  for (const entry of node.dependsOn.split(',').map((e) => e.trim()).filter(Boolean)) {
    const [name, kind, namespace = node.namespace] = entry.split('/').reverse();
    const dep = cluster.workloads.find(
      (w) => w.name === name && w.namespace === namespace && (!kind || w.kind === kind.toLowerCase()),
    );
    if (dep) add(dep, DEPENDS_ON_ANNOTATION);
  }
  return found;
}

function findMissing({ spec, namespace, name }: WorkloadNode, data: NamespaceData): K8sMissingResource[] {
  const missing: K8sMissingResource[] = [];
  const check = (
    kind: K8sMissingResource['kind'],
    resource: string | undefined,
    exists: (n: string) => boolean,
  ) => {
    if (resource && !exists(resource)) {
      missing.push({ kind, namespace, name: resource, requiredBy: name });
    }
  };
  const secret = (ref?: { name?: string; optional?: boolean }) =>
    !ref?.optional && check('secret', ref?.name, (n) => data.secrets.has(n));
  const configMap = (ref?: { name?: string; optional?: boolean }) =>
    !ref?.optional && check('configmap', ref?.name, (n) => data.configMaps.has(n));

  for (const c of allContainers(spec)) {
    for (const from of c.envFrom ?? []) {
      secret(from.secretRef);
      configMap(from.configMapRef);
    }
    for (const env of c.env ?? []) {
      secret(env.valueFrom?.secretKeyRef);
      configMap(env.valueFrom?.configMapKeyRef);
    }
  }
  for (const volume of spec.volumes ?? []) {
    check('pvc', volume.persistentVolumeClaim?.claimName, (n) => data.pvcs.has(n));
    configMap(volume.configMap);
    secret(volume.secret && { name: volume.secret.secretName, optional: volume.secret.optional });
  }
  return missing;
}
