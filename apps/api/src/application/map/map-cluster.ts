import type { K8sPod, K8sWorkload, MapNode } from '@vmcontrol/shared';
import type { WorkloadLinks } from '../k8s/k8s-dependency.service.js';
import type { MapGraph } from './map-graph.js';
import {
  findEngine,
  imageBase,
  isRunnerImage,
  splitNamespace,
  toTitle,
  workloadTitle,
} from './map-names.js';
import type { MapSources } from './map-sources.js';

export interface ClusterItem {
  id: string;
  workload: K8sWorkload;
  links: WorkloadLinks | undefined;
  pods: K8sPod[];
  project: string;
  isOn: boolean;
  hosts: string[];
}

export interface ClusterView {
  items: ClusterItem[];
  tunnel: ClusterItem | undefined;
  gateway: ClusterItem | undefined;
  keepalive: ClusterItem | undefined;
  runners: ClusterItem[];
  system: ClusterItem[];
  panel: ClusterItem[];
  projects: Map<string, ClusterItem[]>;
  panelHosts: string[];
}

const KIND_LABEL: Record<string, string> = {
  deployment: 'Deployment',
  statefulset: 'StatefulSet',
  daemonset: 'DaemonSet',
  cronjob: 'CronJob',
};

const images = (w: K8sWorkload) => w.containers.map((c) => c.image);
const hasImage = (item: ClusterItem, name: RegExp) =>
  images(item.workload).some((i) => name.test(imageBase(i)));

export const formatMemory = (raw: string) =>
  raw.replace(/Mi$/, ' MB').replace(/Gi$/, ' GB').replace('.', ',');

function ownsPod(w: K8sWorkload, pod: K8sPod): boolean {
  if (pod.namespace !== w.namespace || !pod.ownerName) return false;
  if (w.kind === 'deployment') {
    return pod.ownerKind === 'ReplicaSet' && pod.ownerName.replace(/-[a-z0-9]+$/, '') === w.name;
  }
  return pod.ownerKind?.toLowerCase() === w.kind && pod.ownerName === w.name;
}

export function readCluster(sources: MapSources): ClusterView {
  const { workloads, pods, links, ingresses, panel, systemNamespaces } = sources;
  const panelName = panel.service.replace(/\.service$/, '');
  const items = (workloads ?? [])
    .filter((w) => !images(w).every((i) => imageBase(i) === 'klipper-lb'))
    .map((workload): ClusterItem => {
      const id = `${workload.namespace}/${workload.kind}/${workload.name}`;
      return {
        id,
        workload,
        links: links?.find((l) => `${l.namespace}/${l.kind}/${l.name}` === id),
        pods: (pods ?? []).filter((p) => ownsPod(workload, p)),
        project: splitNamespace(workload.namespace).project,
        isOn: workload.kind === 'cronjob' ? !workload.suspended : workload.desiredReplicas > 0,
        hosts: [],
      };
    });

  const panelHosts: string[] = [];
  for (const ingress of ingresses ?? []) {
    for (const path of ingress.paths) {
      const target = items.find(
        (i) =>
          i.workload.namespace === ingress.namespace &&
          i.links?.services.some((s) => s.name === path.serviceName),
      );
      const list = target?.hosts ?? (path.serviceName.startsWith(panelName) ? panelHosts : null);
      if (list && path.host && !list.includes(path.host)) list.push(path.host);
    }
  }

  const isSystem = (i: ClusterItem) => systemNamespaces.has(i.workload.namespace);
  const view: ClusterView = {
    items,
    tunnel: items.find((i) => hasImage(i, /^cloudflared$/)),
    gateway: items.find((i) => isSystem(i) && hasImage(i, /traefik|ingress-nginx/)),
    keepalive: items.find((i) => i.workload.name.includes('keepalive')),
    runners: items.filter((i) => images(i.workload).some(isRunnerImage)),
    system: [],
    panel: [],
    projects: new Map(),
    panelHosts,
  };
  const placed = new Set([view.tunnel, view.gateway, view.keepalive, ...view.runners]);
  for (const item of items) {
    if (placed.has(item)) continue;
    if (isSystem(item)) view.system.push(item);
    else if (item.workload.name.startsWith(`${panelName}-`)) view.panel.push(item);
    else view.projects.set(item.project, [...(view.projects.get(item.project) ?? []), item]);
  }
  return view;
}

function podProblem(item: ClusterItem): string | null {
  const { workload } = item;
  if (!item.isOn || workload.kind === 'cronjob' || workload.readyReplicas >= workload.desiredReplicas) {
    return null;
  }
  const reason = item.pods.flatMap((p) => p.containers).find((c) => c.reason)?.reason;
  const count = `${workload.readyReplicas} de ${workload.desiredReplicas} pods prontos`;
  return reason ? `Só ${count}. Motivo: ${reason}.` : `Só ${count}.`;
}

function memoryOf(item: ClusterItem): string | null {
  const used = item.pods.filter((p) => p.memUsage);
  if (used.length === 0) return null;
  return used.map((p) => formatMemory(p.memUsage!)).join(' + ');
}

export interface WorkloadNodeOptions {
  parent: string;
  column?: number;
  name?: string;
  summary?: string;
  route?: string;
  warning?: string | null;
}

export function drawWorkload(
  graph: MapGraph,
  sources: MapSources,
  item: ClusterItem,
  options: WorkloadNodeOptions,
): void {
  const { workload, links, id } = item;
  const env = splitNamespace(workload.namespace).env;
  const isTestEnv = env !== null && !env.startsWith('prod');
  const name = options.name ?? workloadTitle(workload.name, item.project, images(workload));
  const engine = findEngine(images(workload));
  const memory = memoryOf(item);
  const state: MapNode['state'] = item.isOn ? 'ok' : 'off';
  const replicas =
    workload.kind === 'cronjob'
      ? { label: 'Agenda', value: workload.schedule ?? 'Sem agenda' }
      : { label: 'Réplicas', value: `${workload.readyReplicas} de ${workload.desiredReplicas}` };
  const problem = podProblem(item);

  graph.node({
    id,
    parent: options.parent,
    column: options.column ?? (links?.isDataService ? 1 : 0),
    name: isTestEnv ? `${name} (${toTitle(env)})` : name,
    summary: !item.isOn
      ? 'Desligado'
      : (options.summary ?? memory ?? KIND_LABEL[workload.kind] ?? workload.kind),
    state: problem ? 'warning' : state,
    route:
      options.route ??
      (engine && /postgres|mongo|redis/i.test(engine.name) && item.isOn
        ? '/databases'
        : '/k8s/workloads'),
    warning: problem ?? options.warning ?? null,
    facts: [
      { label: 'Nome no cluster', value: workload.name },
      { label: 'Namespace', value: workload.namespace },
      { label: 'Tipo', value: KIND_LABEL[workload.kind] ?? workload.kind },
      replicas,
      ...(memory ? [{ label: 'Memória agora', value: memory }] : []),
      ...(item.hosts.length > 0 ? [{ label: 'Endereço', value: item.hosts.join(', ') }] : []),
      ...(links?.allowedClients
        ? [{ label: 'Quem pode entrar', value: links.allowedClients.join(', ') || 'Ninguém' }]
        : []),
    ],
  });
  if (workload.kind === 'cronjob') return;

  const services = links?.services ?? [];
  const pods = item.pods.map((pod) =>
    graph.node({
      id: `pod:${pod.namespace}/${pod.name}`,
      parent: id,
      column: 1,
      name: pod.name,
      summary: pod.memUsage ? `Pod, ${formatMemory(pod.memUsage)}` : 'Pod',
      state: pod.ready ? 'ok' : 'warning',
      isPod: true,
      route: '/k8s/workloads',
      facts: [
        { label: 'Situação', value: pod.ready ? 'Pronto' : pod.phase },
        { label: 'Reinícios', value: String(pod.restarts) },
        ...(pod.cpuUsage ? [{ label: 'CPU agora', value: pod.cpuUsage }] : []),
        ...(pod.memUsage ? [{ label: 'Memória agora', value: formatMemory(pod.memUsage) }] : []),
      ],
    }),
  );
  if (pods.length === 0) {
    pods.push(
      graph.node({
        id: `pod:${id}`,
        parent: id,
        column: 1,
        name: 'Nenhum pod',
        summary: item.isOn ? 'Ainda não subiu' : '0 réplicas',
        state: item.isOn ? 'warning' : 'off',
        isPod: true,
        route: '/k8s/workloads',
      }),
    );
  }

  for (const service of services) {
    const from = graph.node({
      id: `svc:${workload.namespace}/${service.name}`,
      parent: id,
      column: 0,
      name: service.name,
      summary: `Service, porta ${service.ports.join(' e ')}`,
      state,
      route: '/k8s/configs',
    });
    for (const to of pods) {
      graph.edge({
        from,
        to,
        label: 'entrega',
        lenses: [],
        what: 'O Service é o nome fixo do serviço. Ele repassa a chamada ao pod que estiver no ar.',
        how: 'Rede interna do cluster',
        ifStops: 'O serviço fica sem responder',
        evidence: 'Definida no cluster',
      });
    }
  }
  for (const claim of links?.claims ?? []) {
    const volume = sources.claims?.find(
      (c) => c.namespace === workload.namespace && c.name === claim,
    );
    const isMissing = sources.claims !== null && !volume;
    const to = graph.node({
      id: `pvc:${workload.namespace}/${claim}`,
      parent: id,
      column: 2,
      name: claim,
      summary: isMissing
        ? 'Volume apagado'
        : `Volume${volume?.capacity ? `, ${formatMemory(volume.capacity)}` : ''}`,
      state: isMissing && item.isOn ? 'warning' : state,
      warning: isMissing && item.isOn ? 'O volume não existe mais. O serviço não sobe sem ele.' : null,
      route: '/k8s/storage',
    });
    for (const from of pods) {
      graph.edge({
        from,
        to,
        label: 'grava',
        lenses: ['data'],
        what: 'O pod guarda os dados neste volume, que continua existindo quando o pod reinicia.',
        how: 'Disco da VPS',
        ifStops: 'Os dados ficam inacessíveis',
        evidence: 'Definida no cluster',
      });
    }
  }
}

const humanList = (keys: string[]) =>
  keys.length > 3 ? `${keys.slice(0, 3).join(', ')} e mais ${keys.length - 3}` : keys.join(', ');

export function linkWorkloads(
  graph: MapGraph,
  sources: MapSources,
  view: ClusterView,
  panelId: string,
): void {
  const byId = new Map(view.items.map((i) => [i.id, i]));
  const hidden = new Set<ClusterItem | undefined>([
    ...view.system,
    view.tunnel,
    view.gateway,
    view.keepalive,
  ]);

  const uses = (from: string, target: ClusterItem, evidence: string, confirmed: boolean) => {
    const engine = findEngine(images(target.workload));
    const port = target.links?.services[0]?.ports[0];
    const lenses: Array<'data' | 'security'> = ['data'];
    if (target.links?.allowedClients) lenses.push('security');
    graph.edge({
      from,
      to: target.id,
      label: engine?.verb ?? 'chama',
      lenses,
      what: engine?.does ?? 'Faz chamadas a este serviço para funcionar.',
      how: `${engine?.protocol ?? 'Rede interna'}${port ? `, porta ${port}` : ''}`,
      ifStops: engine?.ifStops ?? 'Quem chama pode falhar',
      evidence,
      confirmed,
    });
  };

  for (const item of view.items) {
    if (hidden.has(item)) continue;
    for (const dep of item.links?.dependencies ?? []) {
      const target = byId.get(`${dep.ref.namespace}/${dep.ref.kind}/${dep.ref.name}`);
      if (target && !hidden.has(target)) {
        uses(item.id, target, `Lida na configuração: ${humanList(dep.foundIn)}`, false);
      }
    }
  }
  if (sources.panel.databaseConnected) {
    for (const item of view.panel) uses(panelId, item, 'O painel está conectado', true);
  }

  const podOwner = new Map(view.items.flatMap((i) => i.pods.map((p) => [p.podIp, i] as const)));
  for (const { from, toIp, toPort } of sources.connections ?? []) {
    const source = podOwner.get(from);
    const target =
      podOwner.get(toIp) ??
      view.items.find((i) =>
        i.links?.services.some((s) => s.clusterIp === toIp && s.ports.includes(toPort)),
      );
    if (!source || !target || source === target || hidden.has(source) || hidden.has(target)) {
      continue;
    }
    if (!graph.confirm(source.id, target.id)) {
      uses(source.id, target, 'Conexão vista aberta', true);
    }
  }
}
