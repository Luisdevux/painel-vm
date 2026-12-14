import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compileSafeLogRegex,
  detectLogLevel,
  LogExplorerService,
} from './log-explorer.service.js';

describe('LogExplorerService — Regex seguro, severidade e leitura de arquivos .log', () => {
  let tmpDir: string;
  let appsDir: string;
  let repoDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-logs-test-'));
    appsDir = path.join(tmpDir, 'aplicacoes');
    repoDir = path.join(appsDir, 'painel-vm');
    fs.mkdirSync(path.join(appsDir, 'demo-app'), { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });

    const now = Date.now();
    const recent1 = new Date(now - 5 * 60_000).toISOString();
    const recent2 = new Date(now - 3 * 60_000).toISOString();
    const recent3 = new Date(now - 1 * 60_000).toISOString();
    const oldTs = new Date(now - 3 * 60 * 60_000).toISOString();
    fs.writeFileSync(
      path.join(appsDir, 'demo-app', 'app.log'),
      [
        `${oldTs} ERROR Erro antigo fora da janela ECONNREFUSED`,
        `${recent1} INFO Servidor iniciado na porta 3000`,
        `${recent2} WARN Latência acima do esperado (850ms)`,
        `${recent3} ERROR Falha ao conectar no banco ECONNREFUSED`,
      ].join('\n'),
      'utf8',
    );
    fs.writeFileSync(path.join(repoDir, 'internal.log'), 'SECRET=123\n', 'utf8');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('compila regex válido e bloqueia padrões com quantificadores aninhados (anti-ReDoS)', () => {
    const re = compileSafeLogRegex('ECONNREFUSED|timeout');
    expect(re.test('Erro ECONNREFUSED')).toBe(true);
    expect(() => compileSafeLogRegex('(a+)+b')).toThrow(/ReDoS/i);
    expect(() => compileSafeLogRegex('a'.repeat(121))).toThrow(/limite/i);
  });

  it('detecta severidade a partir de syslog, JSON pino e texto livre', () => {
    expect(detectLogLevel('qualquer coisa', 3)).toBe('error');
    expect(detectLogLevel('qualquer coisa', 4)).toBe('warn');
    expect(detectLogLevel('{"level":50,"msg":"crash"}')).toBe('error');
    expect(detectLogLevel('{"level":"warn","msg":"slow"}')).toBe('warn');
    expect(detectLogLevel('CRITICAL CrashLoopBackOff on pod api')).toBe('error');
    expect(detectLogLevel('Server listening on :3005')).toBe('info');
  });

  it('descobre arquivos .log fora do repo do painel, aplica filtros e bloqueia path traversal', async () => {
    const svc = new LogExplorerService({
      systemd: { listUnits: async () => [], readJournal: async () => ({ entries: [] }) } as never,
      k8sWorkloads: { listPods: async () => [], getPodLogs: async () => '' } as never,
      docker: { listContainers: async () => [] } as never,
      dockerClient: { getContainerLogsSnapshot: async () => Buffer.alloc(0) } as never,
      aplicacoesRoot: appsDir,
      repoRoot: repoDir,
    });

    const sources = await svc.listSources();
    expect(sources.sources.map((s) => s.id)).toContain('file:demo-app/app.log');
    expect(sources.sources.map((s) => s.id)).not.toContain('file:painel-vm/internal.log');

    const queried = await svc.queryLogs({
      sourceIds: ['file:demo-app/app.log'],
      sinceMinutes: 60,
      levels: ['error'],
      search: 'ECONNREFUSED',
      useRegex: false,
      limit: 50,
    });
    expect(queried.entries).toHaveLength(1);
    expect(queried.entries[0]?.level).toBe('error');
    expect(queried.countsByLevel.error).toBe(1);

    const traversal = await svc.queryLogs({
      sourceIds: ['file:../painel-vm/internal.log', 'file:painel-vm/internal.log'],
      sinceMinutes: 60,
      useRegex: false,
      limit: 50,
    });
    expect(traversal.entries).toHaveLength(0);
    expect(traversal.sourceStats.every((s) => Boolean(s.error))).toBe(true);
  });
});
