import { describe, expect, it } from 'vitest';
import { MAX_MODEL_TABLES, MONGO_MODEL_SCRIPT, parseModel } from './database-model.js';

const table = (id: string) => ({ id, schema: null, name: id, rowCount: 0, columns: [] });
const relation = (from: string, to: string) => ({
  name: `${from}_${to}`,
  from,
  fromColumns: ['x'],
  to,
  toColumns: ['id'],
  isInferred: false,
});

describe('parseModel', () => {
  it('acha a linha de JSON no meio dos avisos do cliente', () => {
    const json = JSON.stringify({ tables: [table('a'), table('b')], relations: [relation('a', 'b')] });
    const model = parseModel(`aviso do cliente\n${json}\n`);
    expect(model.tables).toHaveLength(2);
    expect(model.relations).toHaveLength(1);
    expect(model.isTruncated).toBe(false);
  });

  it('corta no limite e tira a ligação que ficou sem ponta', () => {
    const tables = Array.from({ length: MAX_MODEL_TABLES + 1 }, (_, i) => table(`t${i}`));
    const relations = [relation('t0', 't1'), relation('t0', `t${MAX_MODEL_TABLES}`)];
    const model = parseModel(JSON.stringify({ tables, relations }));
    expect(model.tables).toHaveLength(MAX_MODEL_TABLES);
    expect(model.relations.map((r) => r.to)).toEqual(['t1']);
    expect(model.isTruncated).toBe(true);
  });

  it('avisa quando o banco não devolve nada', () => {
    expect(() => parseModel('')).toThrow('não devolveu o modelo');
  });
});

describe('MONGO_MODEL_SCRIPT', () => {
  it('continua válido depois de virar uma linha só', () => {
    expect(() => new Function(MONGO_MODEL_SCRIPT.replace(/\n/g, ' '))).not.toThrow();
  });
});
