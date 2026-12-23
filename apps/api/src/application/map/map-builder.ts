import type { MapFinding, SystemMap } from '@vmcontrol/shared';
import { backupWarning, drawBackup } from './map-backup.js';
import {
  drawWorkload,
  linkWorkloads,
  readCluster,
  type ClusterItem,
  type ClusterView,
} from './map-cluster.js';
import { drawEntrance, linkGateway, sshRouteOf } from './map-entrance.js';
import { MapGraph } from './map-graph.js';
import { formatBytes, gigabytes, ID, plural, projectId } from './map-ids.js';
import { imageBase, toTitle } from './map-names.js';
import { drawRunners } from './map-runners.js';
import type { MapSources } from './map-sources.js';

const FULL_DISK_PERCENT = 85;

export function buildSystemMap(sources: MapSources): SystemMap {
  const graph = new MapGraph();
  const view = readCluster(sources);

  drawVps(graph, sources, view);
  drawEntrance(graph, sources, view);
  drawProjects(graph, sources, view);
  drawPanel(graph, sources, view);
  drawRunners(graph, sources, view);
  drawBackup(graph, sources, view);
  drawSystem(graph, sources, view);
  linkGateway(graph, sources, view);
  linkWorkloads(graph, sources, view, ID.panelApp);

  return {
    generatedAt: sources.now.toISOString(),
    nodes: [...graph.nodes.values()],
    edges: graph.edges(),
    findings: buildFindings(graph, sources),
    unavailable: sources.unavailable,
  };
}

function drawVps(graph: MapGraph, { metrics, hostname }: MapSources, view: ClusterView): void {
  const isDiskFull = (metrics?.disk.usedPercent ?? 0) >= FULL_DISK_PERCENT;
  const running = view.items.filter((i) => i.isOn).length;
  graph.node({
    id: ID.vps,
    column: 2,
    name: hostname || 'Servidor (VPS)',
    summary: metrics
      ? `${metrics.cpu.cores} núcleos, ${Math.round(metrics.memory.totalBytes / 1024 ** 3)} GB de memória, disco em ${Math.round(metrics.disk.usedPercent)}%`
      : 'Servidor',
    route: '/monitoring',
    warning: isDiskFull ? 'O disco está quase cheio.' : null,
    facts: [
      ...(metrics
        ? [
            { label: 'CPU agora', value: `${Math.round(metrics.cpu.totalPercent)}%` },
            {
              label: 'Memória',
              value: `${gigabytes(metrics.memory.usedBytes)} de ${gigabytes(metrics.memory.totalBytes)}`,
            },
            {
              label: 'Disco',
              value: `${gigabytes(metrics.disk.usedBytes)} de ${gigabytes(metrics.disk.totalBytes)}`,
            },
          ]
        : []),
      ...(running ? [{ label: 'Serviços no ar', value: String(running) }] : []),
    ],
  });
}

function drawProjects(graph: MapGraph, sources: MapSources, view: ClusterView): void {
  const isOn = (items: ClusterItem[]) => items.some((i) => i.isOn);
  const ordered = [...view.projects].sort(
    ([a, x], [b, y]) => Number(isOn(y)) - Number(isOn(x)) || y.length - x.length || a.localeCompare(b),
  );
  for (const [project, items] of ordered) {
    const on = items.filter((i) => i.isOn);
    const hosts = on.flatMap((i) => i.hosts);
    const address = hosts.length ? plural(hosts.length, 'endereço', 'endereços') : 'Sem endereço público';
    graph.node({
      id: projectId(project),
      parent: ID.vps,
      column: 1,
      name: toTitle(project),
      summary: on.length ? address : 'Desligado',
      state: on.length ? 'ok' : 'off',
      route: '/projects',
      isProject: true,
      facts: [
        { label: 'Serviços no ar', value: `${on.length} de ${items.length}` },
        { label: 'Namespaces', value: [...new Set(items.map((i) => i.workload.namespace))].join(', ') },
        ...(hosts.length ? [{ label: 'Endereços', value: hosts.join(', ') }] : []),
      ],
    });
    for (const item of items) {
      drawWorkload(graph, sources, item, { parent: projectId(project), warning: backupWarning(item) });
      if (item.workload.containers.some((c) => imageBase(c.image) === 'garage')) {
        drawBuckets(graph, sources, item);
      }
    }
  }
}

function drawBuckets(graph: MapGraph, { buckets }: MapSources, server: ClusterItem): void {
  for (const bucket of buckets ?? []) {
    const id = graph.node({
      id: `bucket:${bucket.id}`,
      parent: projectId(server.project),
      column: 2,
      name: bucket.name,
      summary: bucket.isPublic ? 'Bucket, aberto ao público' : 'Bucket',
      route: '/buckets',
      facts: [
        { label: 'Arquivos', value: bucket.objects.toLocaleString('pt-BR') },
        { label: 'Tamanho', value: formatBytes(bucket.bytes) },
        { label: 'Servidor', value: bucket.server },
      ],
    });
    graph.edge({
      from: server.id,
      to: id,
      label: 'guarda',
      lenses: ['data'],
      what: 'O Garage guarda aqui os arquivos do bucket.',
      how: 'Interno ao Garage',
      ifStops: 'Os arquivos ficam inacessíveis',
      evidence: 'Lida no Garage',
    });
  }
}

function drawPanel(graph: MapGraph, sources: MapSources, view: ClusterView): void {
  graph.node({
    id: ID.panel,
    parent: ID.vps,
    column: 1,
    name: 'VM Control',
    summary: 'Este painel',
    route: '/settings',
    isProject: true,
    facts: view.panelHosts.length ? [{ label: 'Endereço', value: view.panelHosts.join(', ') }] : [],
  });
  graph.node({
    id: ID.panelApp,
    parent: ID.panel,
    name: 'Painel',
    summary: 'Serviço do sistema',
    route: '/host/services',
    facts: [
      { label: 'Serviço', value: sources.panel.service },
      { label: 'Porta', value: `${sources.panel.port}, só na rede interna` },
    ],
  });
  for (const item of view.panel) {
    drawWorkload(graph, sources, item, { parent: ID.panel, warning: backupWarning(item) });
  }
}

function drawSystem(graph: MapGraph, sources: MapSources, view: ClusterView): void {
  if (view.system.length > 0) {
    graph.node({
      id: ID.cluster,
      parent: ID.vps,
      column: 2,
      name: 'Kubernetes (K3s)',
      summary: 'Sistema do cluster',
      route: '/k8s/cluster',
    });
    for (const item of view.system) {
      drawWorkload(graph, sources, item, { parent: ID.cluster, column: 0 });
    }
  }
  if (view.keepalive) {
    drawWorkload(graph, sources, view.keepalive, {
      parent: ID.vps,
      column: 2,
      summary: 'Rotina auxiliar do host',
      route: '/host/system',
    });
  }
}

function buildFindings(graph: MapGraph, sources: MapSources): MapFinding[] {
  const projectOf = (id: string) => {
    let node = graph.nodes.get(id);
    while (node && !node.isProject && node.parent) node = graph.nodes.get(node.parent);
    return node?.name ?? '';
  };
  const published = graph.edges().filter((e) => e.label === 'publica' && e.active);
  const publishing = [...new Set(published.map((e) => projectOf(e.to)))];
  const restricted = (sources.links ?? []).filter((l) => l.allowedClients).length;
  const enabledBackups = (sources.backupPolicies ?? []).filter((p) => p.enabled).length;

  return [
    {
      lens: 'access',
      title: 'Todo site entra pelo túnel da Cloudflare.',
      detail: 'Nenhuma porta da web precisa ficar aberta no servidor.',
    },
    {
      lens: 'security',
      title: sshRouteOf(sources)
        ? 'Nada entra direto de fora: o SSH também passa pelo túnel.'
        : 'A entrada direta externa costuma se limitar à porta SSH.',
      detail: restricted
        ? `${plural(restricted, 'serviço aceita', 'serviços aceitam')} apenas clientes da lista.`
        : '',
    },
    {
      lens: 'data',
      title: enabledBackups
        ? `${plural(enabledBackups, 'política de backup ativa', 'políticas de backup ativas')}.`
        : 'Nenhuma política automática de backup configurada.',
      detail: sources.backupProvider ? `Destino remoto: ${sources.backupProvider}.` : '',
    },
    {
      lens: 'deploy',
      title: publishing.length ? 'Publicação automática ativa:' : 'Nenhum runner associado automaticamente.',
      detail: publishing.join(', '),
    },
  ];
}
