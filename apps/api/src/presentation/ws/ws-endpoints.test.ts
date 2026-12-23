import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildApp, type AppContext } from '../../app.js';
import type { AppEnv } from '../../config/env.js';

function createWsTestEnv(tmpDir: string): AppEnv {
  return {
    NODE_ENV: 'test',
    HOST: '127.0.0.1',
    PORT: 0,
    AUTH_MODE: 'cloudflare',
    LOCAL_AUTH_EMAIL: '',
    LOCAL_AUTH_PASSWORD: '',
    LOCAL_SESSION_TTL_SECONDS: 86400,
    MONGODB_URI: '',
    CF_ACCESS_TEAM_DOMAIN: 'https://test.cloudflareaccess.com',
    CF_ACCESS_AUD: 'test-aud',
    CF_ACCESS_ALLOWED_EMAILS: 'tester@vmcontrol.local',
    DEV_AUTH_BYPASS: true,
    DEV_USER_EMAIL: 'tester@vmcontrol.local',
    SUDO_COOKIE_SECRET: 'test-secret-super-seguro-32-chars-minimo-ws',
    SUDO_TTL_SECONDS: 900,
    APLICACOES_ROOT: tmpDir,
    KUBECONFIG_PATH: '/nonexistent/k3s.yaml',
    DOCKER_SOCKET_PATH: '/nonexistent/docker.sock',
    PANEL_SERVICE_NAME: 'vmcontrol.service',
    GARAGE_NAMESPACE: 'garage-prod',
    GARAGE_SERVICE: 'garage-service',
    GARAGE_SECRET: 'garage-secrets',
    GARAGE_S3_PUBLIC_URL: '',
    LOCAL_SECURITY_STORE: '.vmcontrol-test/security-ws.json',
    METRICS_COLLECT_INTERVAL_MS: 60_000,
    METRICS_FLUSH_INTERVAL_MS: 60_000,
    PUBLIC_ORIGIN: 'http://127.0.0.1:4100',
    allowedEmails: ['tester@vmcontrol.local'],
    repoRoot: process.cwd(),
    localSecurityStoreAbs: path.join(tmpDir, '.vmcontrol-test/security-ws.json'),
  };
}

function receiveFirstJsonMessage(url: string, timeoutMs = 5_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`Timeout aguardando mensagem WS de ${url}`));
    }, timeoutMs);

    ws.once('message', (data: Buffer | string) => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
        ws.close();
        resolve(parsed);
      } catch (err) {
        ws.close();
        reject(err);
      }
    });

    ws.once('error', (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('WebSocket Endpoints Integration (Fase 5)', () => {
  let ctx: AppContext;
  let tmpDir: string;
  let wsBaseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-ws-'));
    fs.writeFileSync(path.join(tmpDir, 'sample.log'), 'linha-1\nlinha-2\nERROR linha-3\n', 'utf8');
    ctx = await buildApp(createWsTestEnv(tmpDir), { logger: false });
    const address = await ctx.app.listen({ host: '127.0.0.1', port: 0 });
    wsBaseUrl = address.replace(/^http/, 'ws');
  });

  afterAll(async () => {
    if (ctx) {
      ctx.ptyManager.killAll();
      ctx.metricsCollector.stop();
      ctx.healthCheckService.stop();
      ctx.alertsService.stop();
      ctx.backupService.stop();
      await ctx.app.close();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('envia snapshot em tempo real em /api/metrics/stream', async () => {
    const msg = await receiveFirstJsonMessage(`${wsBaseUrl}/api/metrics/stream`);
    expect(msg.type).toBe('snapshot');
    expect(msg.data).toHaveProperty('cpu');
    expect(msg.data).toHaveProperty('memory');
  });

  it('bloqueia /api/host/packages/stream sem PIN Sudo ativo', async () => {
    const msg = await receiveFirstJsonMessage(`${wsBaseUrl}/api/host/packages/stream?action=update`);
    expect(msg).toMatchObject({ type: 'error', code: 'SUDO_REQUIRED' });
  });

  it('bloqueia /api/host/terminal sem PIN (tanto ubuntu quanto root)', async () => {
    const ubuntuMsg = await receiveFirstJsonMessage(`${wsBaseUrl}/api/host/terminal`);
    expect(ubuntuMsg).toMatchObject({ type: 'error', code: 'SUDO_REQUIRED' });

    const rootMsg = await receiveFirstJsonMessage(`${wsBaseUrl}/api/host/terminal?asRoot=true`);
    expect(rootMsg).toMatchObject({ type: 'error', code: 'SUDO_REQUIRED' });

    const travMsg = await receiveFirstJsonMessage(
      `${wsBaseUrl}/api/host/terminal?cwd=${encodeURIComponent('../../etc')}`,
    );
    expect(travMsg).toMatchObject({ type: 'error', code: 'SUDO_REQUIRED' });
  });

  it('valida parâmetros inválidos em /api/k8s/logs/stream', async () => {
    const msg = await receiveFirstJsonMessage(`${wsBaseUrl}/api/k8s/logs/stream?ns=INVALID_NS&pod=bad`);
    expect(msg.type).toBe('error');
  });

  it('protege /api/files/tail contra traversal/rootMode sem PIN e faz tail em arquivo permitido', async () => {
    const trav = await receiveFirstJsonMessage(
      `${wsBaseUrl}/api/files/tail?path=${encodeURIComponent('../../etc/passwd')}`,
    );
    expect(trav.type).toBe('error');

    const rootNoPin = await receiveFirstJsonMessage(
      `${wsBaseUrl}/api/files/tail?path=%2Fetc%2Fhosts&rootMode=true`,
    );
    expect(rootNoPin).toMatchObject({ type: 'error', code: 'SUDO_REQUIRED' });

    const okLog = await receiveFirstJsonMessage(`${wsBaseUrl}/api/files/tail?path=%2Fsample.log`);
    expect(okLog.type).toBe('log');
    expect(String(okLog.data)).toContain('ERROR linha-3');
  });
});
