import { graphlib, layout } from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import type { DatabaseModel, DatabaseModelRelation, DatabaseModelTable } from '@vmcontrol/shared';

export interface ModelColumn {
  name: string;
  type: string;
  isPrimary: boolean;
  isForeign: boolean;
  isUnique: boolean;
  isNullable: boolean;
}

export type TableNode = Node<
  { table: DatabaseModelTable; columns: ModelColumn[]; hiddenCount: number; isDim: boolean; isFound: boolean },
  'table'
>;
export type RelationEdge = Edge<{ relation: DatabaseModelRelation }>;

export const NODE_WIDTH = 264;
export const HEADER_HEIGHT = 36;
export const ROW_HEIGHT = 24;
const GAP = 40;
const FULL_WIDTH = NODE_WIDTH * 5 + GAP * 4;

const TYPE_NAMES: Array<[RegExp, string]> = [
  [/^character varying/, 'varchar'],
  [/^character\b/, 'char'],
  [/^timestamp(\(\d+\))? with time zone/, 'timestamptz$1'],
  [/^timestamp(\(\d+\))? without time zone/, 'timestamp$1'],
  [/^double precision/, 'double'],
];

/** Nome curto do tipo, como se escreve no SQL. */
export function shortType(type: string): string {
  const match = TYPE_NAMES.find(([pattern]) => pattern.test(type));
  return match ? type.replace(match[0], match[1]) : type;
}

/** Cada linha do filho aponta para uma linha só do pai, e nunca se repete: um para um. */
export function isOneToOne(table: DatabaseModelTable, relation: DatabaseModelRelation): boolean {
  if (relation.isInferred) return false;
  const primary = table.columns.filter((c) => c.isPrimary).map((c) => c.name);
  const isWholeKey =
    primary.length === relation.fromColumns.length && primary.every((name) => relation.fromColumns.includes(name));
  const [only, ...others] = relation.fromColumns;
  return isWholeKey || (others.length === 0 && table.columns.some((c) => c.name === only && c.isUnique));
}

const heightOf = (rows: number) => HEADER_HEIGHT + rows * ROW_HEIGHT + 2;

/** Tabelas ligadas em fluxo, da referenciada para quem aponta; as soltas ficam em fileiras embaixo. */
function placeTables(sizes: Map<string, number>, relations: DatabaseModelRelation[]): Map<string, { x: number; y: number }> {
  const graph = new graphlib.Graph({ multigraph: true });
  graph.setGraph({ rankdir: 'LR', nodesep: GAP, ranksep: 110 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const { from, to, name } of relations) {
    for (const id of [from, to]) {
      if (!graph.hasNode(id)) graph.setNode(id, { width: NODE_WIDTH, height: sizes.get(id)! });
    }
    if (from !== to) graph.setEdge(to, from, {}, name);
  }
  if (graph.nodeCount() > 0) layout(graph);

  const places = new Map<string, { x: number; y: number }>();
  let bottom = 0;
  for (const id of graph.nodes()) {
    const { x, y, height } = graph.node(id) as { x: number; y: number; height: number };
    places.set(id, { x: x - NODE_WIDTH / 2, y: y - height / 2 });
    bottom = Math.max(bottom, y + height / 2 + GAP * 2);
  }

  let x = 0;
  let rowHeight = 0;
  for (const [id, height] of sizes) {
    if (places.has(id)) continue;
    if (x + NODE_WIDTH > FULL_WIDTH) {
      x = 0;
      bottom += rowHeight + GAP;
      rowHeight = 0;
    }
    places.set(id, { x, y: bottom });
    x += NODE_WIDTH + GAP;
    rowHeight = Math.max(rowHeight, height);
  }
  return places;
}

export function buildModelGraph(model: DatabaseModel, onlyKeys: boolean): { nodes: TableNode[]; edges: RelationEdge[] } {
  const tables = new Map(model.tables.map((t) => [t.id, t]));
  const foreign = new Set(model.relations.flatMap((r) => r.fromColumns.map((c) => `${r.from}|${c}`)));
  const pointed = new Set(model.relations.flatMap((r) => r.toColumns.map((c) => `${r.to}|${c}`)));

  const columns = new Map(
    model.tables.map((table) => [
      table.id,
      table.columns
        .map((c): ModelColumn => ({ ...c, isForeign: foreign.has(`${table.id}|${c.name}`) }))
        .filter((c) => !onlyKeys || c.isPrimary || c.isForeign || pointed.has(`${table.id}|${c.name}`)),
    ]),
  );
  const rowsOf = (table: DatabaseModelTable) => {
    const shown = columns.get(table.id)!.length;
    return shown + (shown < table.columns.length ? 1 : 0);
  };
  const places = placeTables(new Map(model.tables.map((t) => [t.id, heightOf(rowsOf(t))])), model.relations);

  return {
    nodes: model.tables.map((table) => ({
      id: table.id,
      type: 'table',
      position: places.get(table.id)!,
      data: {
        table,
        columns: columns.get(table.id)!,
        hiddenCount: table.columns.length - columns.get(table.id)!.length,
        isDim: false,
        isFound: false,
      },
    })),
    edges: model.relations.map((relation) => ({
      id: `${relation.from}|${relation.name}`,
      source: relation.to,
      sourceHandle: relation.toColumns[0],
      target: relation.from,
      targetHandle: relation.fromColumns[0],
      markerStart: 'model-one',
      markerEnd: isOneToOne(tables.get(relation.from)!, relation) ? 'model-one' : 'model-many',
      data: { relation },
    })),
  };
}

/** `public` é o padrão do Postgres: só atrapalha a leitura. */
export const tableTitle = (id: string) => id.replace(/^public\./, '');

export function describeRelation(relation: DatabaseModelRelation): string {
  const from = `${tableTitle(relation.from)} (${relation.fromColumns.join(', ')})`;
  const to = `${tableTitle(relation.to)} (${relation.toColumns.join(', ')})`;
  return `${from} aponta para ${to}${relation.isInferred ? ', deduzida dos dados' : ''}`;
}
