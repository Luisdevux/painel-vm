import { drawWorkload, type ClusterItem, type ClusterView } from './map-cluster.js';
import type { MapGraph } from './map-graph.js';
import { ID, projectId } from './map-ids.js';
import { imageBase, splitNamespace, toTitle } from './map-names.js';
import type { MapSources } from './map-sources.js';

const UNIT_PREFIX = 'actions.runner.';
const runnerSuffix = (name: string) => /runner-(.+)$/.exec(name)?.[1] ?? null;

export function findRunnerTarget(
  runner: string,
  { projects }: Pick<ClusterView, 'projects'>,
): string | null {
  const name = runnerSuffix(runner);
  if (!name) return null;
  const isTest = (i: ClusterItem) => !/^prod/.test(splitNamespace(i.workload.namespace).env ?? 'prod');
  const items = [...projects.values()].flat().filter((i) => !isTest(i));
  const exact = items.find((i) => i.workload.name === name);
  if (exact) return exact.id;
  if (projects.has(name)) return projectId(name);
  const similar = items.find((i) => i.workload.name.startsWith(`${name}-`));
  return similar ? projectId(similar.project) : null;
}

export function drawRunners(graph: MapGraph, sources: MapSources, view: ClusterView): void {
  const units = sources.units?.filter((u) => u.name.startsWith(UNIT_PREFIX)) ?? [];
  if (view.runners.length + units.length === 0) return;
  graph.node({
    id: ID.runners,
    parent: ID.vps,
    column: 2,
    name: 'Runners',
    summary: 'Publicam os projetos',
    route: '/projects',
  });

  const panelName = sources.panel.service.replace(/\.service$/, '');
  for (const unit of units) {
    const isOn = unit.activeState === 'active';
    const publishesPanel = unit.name.includes(panelName);
    const id = graph.node({
      id: `unit:${unit.name}`,
      parent: ID.runners,
      name: publishesPanel ? 'Runner do painel' : 'Runner do sistema',
      summary: isOn ? 'Runner do GitHub' : 'Parado',
      state: isOn ? 'ok' : 'off',
      route: '/host/services',
      facts: [
        { label: 'Serviço', value: unit.name },
        { label: 'Onde roda', value: 'Direto na VPS, fora do Kubernetes' },
      ],
    });
    linkPush(graph, ID.github, id);
    if (publishesPanel) linkPublish(graph, id, ID.panelApp);
  }

  for (const item of view.runners) {
    const isGitlab = item.workload.containers.some((c) => imageBase(c.image).includes('gitlab'));
    drawWorkload(graph, sources, item, {
      parent: ID.runners,
      column: 0,
      name: `Runner ${toTitle(runnerSuffix(item.workload.name) ?? '')}`.trim(),
      summary: isGitlab ? 'Runner do GitLab' : 'Runner do GitHub',
    });
    linkPush(graph, isGitlab ? ID.gitlab : ID.github, item.id);
    const target = findRunnerTarget(item.workload.name, view);
    if (target) linkPublish(graph, item.id, target);
  }
}

function linkPush(
  graph: MapGraph,
  origin: typeof ID.github | typeof ID.gitlab,
  runner: string,
): void {
  if (!graph.nodes.has(origin)) {
    graph.node({
      id: origin,
      column: 3,
      name: origin === ID.github ? 'GitHub' : 'GitLab',
      summary: 'Código e publicação',
      state: 'external',
      external: true,
      route: '/host/git',
    });
  }
  graph.edge({
    from: origin,
    to: runner,
    label: 'push',
    lenses: ['deploy'],
    what: 'Quando há push, o runner busca a tarefa saindo da VPS.',
    how: 'HTTPS, a partir da VPS',
    ifStops: 'O projeto não atualiza sozinho',
    evidence: 'Definida no runner',
  });
}

function linkPublish(graph: MapGraph, runner: string, target: string): void {
  graph.edge({
    from: runner,
    to: target,
    label: 'publica',
    lenses: ['deploy'],
    what: `Troca a versão no ar de ${graph.nodes.get(target)?.name ?? 'um projeto'} pela que passou no pipeline.`,
    how: 'Depois de cada push',
    ifStops: 'A versão atual continua no ar, sem novidades',
    evidence: 'Pelo nome do runner',
    confirmed: false,
  });
}
