import { describe, expect, it } from 'vitest';
import { formatDotEnv, parseDotEnv } from './kv-entries';

describe('kv-entries', () => {
  it('preserva aspas, barras, escapes e valores multilinha', () => {
    const raw = [
      'export SIMPLE=abc',
      'QUOTED="linha 1\\nlinha 2\\t\\"ok\\"\\\\fim" # comentário',
      "SINGLE='literal\\nsem escape'",
      'MULTILINE="primeira',
      'segunda"',
    ].join('\n');

    expect(parseDotEnv(raw)).toEqual({
      SIMPLE: 'abc',
      QUOTED: 'linha 1\nlinha 2\t"ok"\\fim',
      SINGLE: 'literal\\nsem escape',
      MULTILINE: 'primeira\nsegunda',
    });
  });

  it('faz round-trip com formatDotEnv mantendo valores especiais', () => {
    const entries = [
      { id: '1', key: 'CERT', value: '-----BEGIN-----\nABC\\DEF "X"\n-----END-----' },
      { id: '2', key: 'PORT', value: '3000' },
    ];
    expect(parseDotEnv(formatDotEnv(entries))).toEqual({
      CERT: entries[0]!.value,
      PORT: '3000',
    });
  });
});
