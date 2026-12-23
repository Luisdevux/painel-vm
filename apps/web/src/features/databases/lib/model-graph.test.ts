import type { DatabaseModel } from '@vmcontrol/shared';
import { describe, expect, it } from 'vitest';
import { buildModelGraph, describeRelation, isOneToOne, shortType } from './model-graph';

const column = (name: string, extra = {}) => ({
  name,
  type: 'text',
  isNullable: false,
  isPrimary: false,
  isUnique: false,
  ...extra,
});
const table = (name: string, columns: ReturnType<typeof column>[]) => ({
  id: `public.${name}`,
  schema: 'public',
  name,
  rowCount: 1,
  columns,
});
const relation = (from: string, fromColumn: string, to: string) => ({
  name: `${from}_${fromColumn}_fkey`,
  from: `public.${from}`,
  fromColumns: [fromColumn],
  to: `public.${to}`,
  toColumns: ['id'],
  isInferred: false,
});
const id = column('id', { isPrimary: true, isUnique: true });

const model: DatabaseModel = {
  engine: 'postgres',
  database: 'loja',
  tables: [
    table('clientes', [id, column('nome')]),
    table('pedidos', [id, column('cliente_id'), column('pai_id'), column('total')]),
    table('perfis', [id, column('cliente_id', { isUnique: true })]),
    table('avulsa', [column('texto')]),
  ],
  relations: [
    relation('pedidos', 'cliente_id', 'clientes'),
    relation('perfis', 'cliente_id', 'clientes'),
    relation('pedidos', 'pai_id', 'pedidos'),
  ],
  isTruncated: false,
};

describe('buildModelGraph', () => {
  it('marca chave primária e estrangeira e liga coluna com coluna', () => {
    const { nodes, edges } = buildModelGraph(model, false);
    const orders = nodes.find((n) => n.id === 'public.pedidos')!;
    expect(orders.data.columns.map((c) => [c.name, c.isPrimary, c.isForeign])).toEqual([
      ['id', true, false],
      ['cliente_id', false, true],
      ['pai_id', false, true],
      ['total', false, false],
    ]);
    expect(edges[0]).toMatchObject({
      source: 'public.clientes',
      sourceHandle: 'id',
      target: 'public.pedidos',
      targetHandle: 'cliente_id',
      markerEnd: 'model-many',
    });
    expect(edges[1]!.markerEnd).toBe('model-one');
  });

  it('com só as chaves, conta as colunas escondidas', () => {
    const { nodes } = buildModelGraph(model, true);
    const orders = nodes.find((n) => n.id === 'public.pedidos')!;
    expect(orders.data.columns.map((c) => c.name)).toEqual(['id', 'cliente_id', 'pai_id']);
    expect(orders.data.hiddenCount).toBe(1);
  });

  it('não põe uma tabela em cima da outra', () => {
    const { nodes } = buildModelGraph(model, false);
    const spots = nodes.map((n) => `${Math.round(n.position.x)},${Math.round(n.position.y)}`);
    expect(new Set(spots).size).toBe(nodes.length);
    const loose = nodes.find((n) => n.id === 'public.avulsa')!;
    expect(nodes.every((n) => n === loose || n.position.y < loose.position.y)).toBe(true);
  });
});

describe('textos', () => {
  it('encurta o tipo e explica a ligação', () => {
    expect(shortType('character varying(36)')).toBe('varchar(36)');
    expect(shortType('timestamp(3) without time zone')).toBe('timestamp(3)');
    expect(shortType('uuid')).toBe('uuid');
    expect(describeRelation(model.relations[0]!)).toBe('pedidos (cliente_id) aponta para clientes (id)');
    expect(isOneToOne(model.tables[1]!, model.relations[0]!)).toBe(false);
  });
});
