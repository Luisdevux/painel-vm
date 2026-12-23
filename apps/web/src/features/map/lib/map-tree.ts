import type { MapEdge, MapLens, MapNode, SystemMap } from '@vmcontrol/shared';
import type { Tone } from '@/components/ui/status-dot';

export type MapMode = 'map' | 'levels' | 'list';
export type MapFilter = 'all' | MapLens | 'warnings';

export interface MapTree {
  nodes: Map<string, MapNode>;
  edges: MapEdge[];
  columnsOf: (id: string | null) => string[][];
  childrenOf: (id: string | null) => string[];
  ancestorsOf: (id: string) => string[];
  isInside: (id: string, container: string) => boolean;
  podsOf: (id: string) => MapNode[];
  hasWarning: (id: string) => boolean;
}

export const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const isInTrouble = (node: MapNode) => node.warning !== null || node.state === 'warning';

export function buildTree(map: SystemMap): MapTree {
  const nodes = new Map(map.nodes.map((n) => [n.id, n]));
  const columns = new Map<string | null, string[][]>();
  for (const node of map.nodes) {
    const list = columns.get(node.parent) ?? [];
    (list[node.column] ??= []).push(node.id);
    columns.set(node.parent, list);
  }
  for (const [parent, list] of columns) columns.set(parent, list.filter(Boolean));

  const columnsOf = (id: string | null) => columns.get(id) ?? [];
  const childrenOf = (id: string | null) => columnsOf(id).flat();
  const ancestorsOf = (id: string) => {
    const found: string[] = [];
    for (let parent = nodes.get(id)?.parent; parent; parent = nodes.get(parent)?.parent) {
      found.push(parent);
    }
    return found;
  };
  const podsOf = (id: string): MapNode[] => {
    const node = nodes.get(id);
    return node?.isPod ? [node] : childrenOf(id).flatMap(podsOf);
  };
  const hasWarning = (id: string): boolean => {
    const node = nodes.get(id);
    return Boolean(node && isInTrouble(node)) || childrenOf(id).some(hasWarning);
  };
  return {
    nodes,
    edges: map.edges,
    columnsOf,
    childrenOf,
    ancestorsOf,
    isInside: (id, container) => id === container || ancestorsOf(id).includes(container),
    podsOf,
    hasWarning,
  };
}

export function createMatcher(
  tree: MapTree,
  filter: MapFilter,
  query: string,
): (id: string) => boolean {
  const term = normalize(query.trim());
  if (term) {
    const own = (id: string) => {
      const node = tree.nodes.get(id)!;
      return normalize([node.name, node.summary, ...node.facts.map((f) => f.value)].join(' ')).includes(term);
    };
    const below = (id: string): boolean => own(id) || tree.childrenOf(id).some(below);
    const isContainer = (id: string) => tree.nodes.get(id)!.parent === null;
    return (id) => below(id) || tree.ancestorsOf(id).some((a) => !isContainer(a) && own(a));
  }
  if (filter === 'all') return () => true;
  if (filter === 'warnings') return tree.hasWarning;

  const involved = new Set<string>();
  for (const edge of tree.edges) {
    if (!edge.lenses.includes(filter)) continue;
    for (const end of [edge.from, edge.to]) {
      for (const id of [end, ...tree.ancestorsOf(end)]) involved.add(id);
    }
  }
  return (id) => involved.has(id);
}

export const containersOf = (tree: MapTree, ids: string[]) => [
  ...new Set(ids.flatMap(tree.ancestorsOf)),
];

export function findByName(tree: MapTree, query: string): string[] {
  const term = normalize(query.trim());
  if (!term) return [];
  return [...tree.nodes.values()].filter((n) => normalize(n.name).includes(term)).map((n) => n.id);
}

export const warningIds = (tree: MapTree) =>
  [...tree.nodes.values()].filter(isInTrouble).map((n) => n.id);

export function toneOf(tree: MapTree, id: string, includeChildren: boolean): Tone | null {
  const node = tree.nodes.get(id)!;
  if (includeChildren ? tree.hasWarning(id) : isInTrouble(node)) return 'warning';
  if (node.state === 'external') return null;
  return node.state === 'off' ? 'off' : 'ok';
}

export function fullName(tree: MapTree, id: string): string {
  const node = tree.nodes.get(id)!;
  const parent = node.parent ? tree.nodes.get(node.parent) : undefined;
  return parent?.isProject ? `${node.name}, ${parent.name}` : node.name;
}
