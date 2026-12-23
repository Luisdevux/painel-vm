import { Link } from 'react-router-dom';
import type { MapEdge, MapNode } from '@vmcontrol/shared';
import { NAV_ITEMS } from '@/components/layout/navigation';
import { Button } from '@/components/ui/button';
import type { MapStateApi } from '../hooks/use-map-state';
import { fullName, type MapTree } from '../lib/map-tree';
import { DetailBlock, DetailRow, DetailsShell, GoToNode } from './DetailsShell';

const screenName = (route: string) =>
  NAV_ITEMS.find((item) => item.path === route.split('?')[0])?.label ?? 'tela';

function groupByEnd(edges: MapEdge[], end: 'from' | 'to') {
  const groups = new Map<string, { labels: Set<string>; isConfirmed: boolean }>();
  for (const edge of edges) {
    const group = groups.get(edge[end]) ?? { labels: new Set<string>(), isConfirmed: false };
    group.labels.add(edge.label);
    group.isConfirmed ||= edge.confirmed;
    groups.set(edge[end], group);
  }
  return [...groups].map(([id, { labels, isConfirmed }]) => ({
    id,
    hint: `${[...labels].join(', ')}${isConfirmed ? '' : ' (deduzido)'}`,
  }));
}

export function NodeDetails({
  tree,
  node,
  state,
}: {
  tree: MapTree;
  node: MapNode;
  state: MapStateApi;
}) {
  const crossing = tree.edges.filter(
    (e) => tree.isInside(e.from, node.id) !== tree.isInside(e.to, node.id),
  );
  const directions = [
    {
      title: 'Chega de',
      items: groupByEnd(
        crossing.filter((e) => tree.isInside(e.to, node.id)),
        'from',
      ),
    },
    {
      title: 'Vai para',
      items: groupByEnd(
        crossing.filter((e) => tree.isInside(e.from, node.id)),
        'to',
      ),
    },
  ];
  const problems = [...tree.nodes.values()].filter(
    (n) => n.warning && tree.isInside(n.id, node.id),
  );
  const canCollapse = state.mode === 'map' && state.open.includes(node.id);

  return (
    <DetailsShell title={node.name} subtitle={node.summary} onClose={state.close}>
      {(node.route || canCollapse) && (
        <div className="mt-3.5 flex flex-wrap gap-2">
          {node.route && (
            <Button asChild size="sm">
              <Link to={node.route}>Abrir {screenName(node.route)}</Link>
            </Button>
          )}
          {canCollapse && (
            <Button variant="outline" size="sm" onClick={() => state.collapse(node.id)}>
              Recolher
            </Button>
          )}
        </div>
      )}
      {problems.length > 0 && (
        <DetailBlock title="Atenção">
          {problems.map((p) => (
            <p key={p.id} className="border-b py-2 text-xs text-amber-700 dark:text-amber-400">
              {p.id === node.id ? p.warning : `${fullName(tree, p.id)}: ${p.warning}`}
            </p>
          ))}
        </DetailBlock>
      )}
      {node.facts.length > 0 && (
        <DetailBlock title="Resumo">
          <dl>
            {node.facts.map((fact) => (
              <DetailRow key={fact.label} label={fact.label}>
                {fact.value}
              </DetailRow>
            ))}
          </dl>
        </DetailBlock>
      )}
      {directions.map(
        ({ title, items }) =>
          items.length > 0 && (
            <DetailBlock key={title} title={title}>
              {items.map(({ id, hint }) => (
                <GoToNode
                  key={id}
                  name={fullName(tree, id)}
                  hint={hint}
                  onClick={() => state.reveal(id)}
                />
              ))}
            </DetailBlock>
          ),
      )}
    </DetailsShell>
  );
}
