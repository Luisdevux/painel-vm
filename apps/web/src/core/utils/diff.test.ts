import { describe, expect, it } from 'vitest';
import { buildSideBySideRows, computeLcsLineDiff } from './diff';

describe('computeLcsLineDiff', () => {
  it('detecta linhas iguais, removidas e adicionadas corretamente', () => {
    const before = 'apiVersion: v1\nkind: ConfigMap\nreplicas: 1';
    const after = 'apiVersion: v1\nkind: ConfigMap\nreplicas: 3\nenv: prod';

    const diff = computeLcsLineDiff(before, after);
    expect(diff.filter((d) => d.type === 'same').map((d) => d.text)).toEqual([
      'apiVersion: v1',
      'kind: ConfigMap',
    ]);
    expect(diff.filter((d) => d.type === 'removed').map((d) => d.text)).toEqual(['replicas: 1']);
    expect(diff.filter((d) => d.type === 'added').map((d) => d.text)).toEqual([
      'replicas: 3',
      'env: prod',
    ]);

    const rows = buildSideBySideRows(diff);
    expect(rows).toHaveLength(4);
    expect(rows[2]?.left?.oldLineNum).toBe(3);
    expect(rows[2]?.right?.newLineNum).toBe(3);
    expect(rows[3]?.left).toBeNull();
    expect(rows[3]?.right?.text).toBe('env: prod');
  });

  it('usa fallback linear seguro para arquivos grandes sem travar memória', () => {
    const a = Array.from({ length: 1600 }, (_, i) => `linha-${i}`).join('\n');
    const b = Array.from({ length: 1600 }, (_, i) => (i === 500 ? 'alterada' : `linha-${i}`)).join('\n');

    const diff = computeLcsLineDiff(a, b);
    expect(diff.some((d) => d.type === 'removed' && d.text === 'linha-500')).toBe(true);
    expect(diff.some((d) => d.type === 'added' && d.text === 'alterada')).toBe(true);
  });
});
