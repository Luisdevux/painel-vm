import { describe, expect, it } from 'vitest';
import {
  assertReadOnlySql,
  assertSafeMongoJsonObject,
  parseCsvTable,
} from './database.service.js';

describe('DatabaseService — Read-Only SQL, MongoDB Filter & CSV Parser', () => {
  it('permite consultas SQL estritamente somente leitura', () => {
    expect(assertReadOnlySql('SELECT id, name FROM users LIMIT 20;')).toBe(
      'SELECT id, name FROM users LIMIT 20',
    );
    expect(assertReadOnlySql('WITH recent AS (SELECT * FROM logs) SELECT * FROM recent')).toContain(
      'WITH recent',
    );
    expect(assertReadOnlySql('SHOW server_version;')).toBe('SHOW server_version');
    expect(assertReadOnlySql('EXPLAIN SELECT 1')).toBe('EXPLAIN SELECT 1');
  });

  it('bloqueia instruções mutantes, DDL e múltiplas queries encadeadas', () => {
    expect(() => assertReadOnlySql('DELETE FROM users')).toThrow(/somente leitura/i);
    expect(() => assertReadOnlySql('UPDATE users SET role = \'admin\'')).toThrow(/somente leitura/i);
    expect(() => assertReadOnlySql('DROP TABLE users')).toThrow(/somente leitura/i);
    expect(() => assertReadOnlySql('SELECT 1; DROP TABLE users')).toThrow(/uma instrução/i);
    expect(() =>
      assertReadOnlySql('WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d'),
    ).toThrow(/escrita\/DDL/i);
    expect(() => assertReadOnlySql('SELECT 1\n\\! id')).toThrow(/contrabarra/i);
    expect(() => assertReadOnlySql('SELECT 1 \\gexec')).toThrow(/meta-comandos/i);
  });

  it('valida filtros JSON MongoDB e bloqueia operadores com execução JS ($where/$function)', () => {
    expect(assertSafeMongoJsonObject('{"status": "ativo", "total": {"$gt": 10}}', 'Filtro')).toEqual({
      status: 'ativo',
      total: { $gt: 10 },
    });
    expect(assertSafeMongoJsonObject('', 'Filtro')).toEqual({});
    expect(() => assertSafeMongoJsonObject('{"$where": "sleep(5000)"}', 'Filtro')).toThrow(
      /bloqueado/i,
    );
    expect(() =>
      assertSafeMongoJsonObject('{"a": {"$function": {"body": "x"}}}', 'Filtro'),
    ).toThrow(/bloqueado/i);
    expect(() => assertSafeMongoJsonObject('[1,2,3]', 'Filtro')).toThrow(/objeto JSON/i);
  });

  it('faz parse seguro de CSV com vírgulas entre aspas e truncamento', () => {
    const csv = 'id,name,bio\n1,"Silva, João","Disse ""olá"""\n2,Maria,Ok\n3,Pedro,Fim\n';
    const res = parseCsvTable(csv, 2);
    expect(res.columns).toEqual(['id', 'name', 'bio']);
    expect(res.rows).toEqual([
      { id: '1', name: 'Silva, João', bio: 'Disse "olá"' },
      { id: '2', name: 'Maria', bio: 'Ok' },
    ]);
    expect(res.truncated).toBe(true);
  });
});
