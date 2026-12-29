import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from './app.js';
import { loadEnv } from './config/env.js';

describe('API Integration (Fase 1)', () => {
  let tmpDir: string;
  let ctx: AppContext;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-app-test-'));
    const appsDir = path.join(tmpDir, 'aplicacoes');
    fs.mkdirSync(appsDir, { recursive: true });
    const env = loadEnv({
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '3099',
      PUBLIC_ORIGIN: 'https://luisfelipe.dpdns.org',
      CF_ACCESS_TEAM_DOMAIN: 'https://luisfelipevm.cloudflareaccess.com',
      DEV_AUTH_BYPASS: 'true',
      DEV_USER_EMAIL: 'tester@vmcontrol.local',
      SUDO_COOKIE_SECRET: 'integration-test-secret-key-0123456789abcdef',
      LOCAL_SECURITY_STORE: path.join(tmpDir, 'security.json'),
      APLICACOES_ROOT: appsDir,
      MONGODB_URI: '',
    });
    ctx = await buildApp(env, { logger: false });
  });

  afterEach(async () => {
    ctx.alertsService.stop();
    ctx.metricsCollector.stop();
    ctx.healthCheckService.stop();
    ctx.ptyManager.killAll();
    await ctx.app.close();
    await ctx.mongo.disconnect();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('responde /api/health sem autenticação', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });

  it('retorna sessão autenticada e completa fluxo setup PIN -> unlock -> lock', async () => {
    const sess1 = await ctx.app.inject({ method: 'GET', url: '/api/auth/session' });
    expect(sess1.statusCode).toBe(200);
    expect(sess1.json()).toMatchObject({
      authenticated: true,
      email: 'tester@vmcontrol.local',
      pinConfigured: false,
      sudoActive: false,
    });

    const setup = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    expect(setup.statusCode).toBe(200);

    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json()).toMatchObject({ active: true });
    const setCookie = unlock.headers['set-cookie'];
    expect(setCookie).toBeDefined();

    const cookieHeader = Array.isArray(setCookie) ? setCookie[0]! : String(setCookie);
    const cookiePair = cookieHeader.split(';')[0]!;

    const sess2 = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie: cookiePair },
    });
    expect(sess2.statusCode).toBe(200);
    expect(sess2.json()).toMatchObject({ pinConfigured: true, sudoActive: true });

    const lock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/lock',
      headers: { cookie: cookiePair },
    });
    expect(lock.statusCode).toBe(200);
    expect(lock.json()).toMatchObject({ active: false });
  });

  it('bloqueia mutações vindas de Origin não autorizado (anti-CSRF)', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      headers: { origin: 'https://evil.attacker.com' },
      payload: { pin: '654321' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('retorna status do sistema, métricas ao vivo e eventos de auditoria', async () => {
    const statusRes = await ctx.app.inject({ method: 'GET', url: '/api/system/status' });
    expect(statusRes.statusCode).toBe(200);
    expect(statusRes.json().services.mongodb.status).toBe('disabled');

    const metricsRes = await ctx.app.inject({ method: 'GET', url: '/api/metrics/latest' });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.json().cpu.cores).toBeGreaterThan(0);

    const auditRes = await ctx.app.inject({ method: 'GET', url: '/api/audit?page=1&pageSize=10' });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json()).toMatchObject({
      source: 'memory',
      page: 1,
      pageSize: 10,
    });
    expect(typeof auditRes.json().total).toBe('number');
  });

  it('exige modo elevado (PIN) para limpeza de disco e libera após unlock', async () => {
    const blocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/disk/cleanup',
      payload: { target: 'images' },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const allowed = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/disk/cleanup',
      headers: { cookie: cookiePair },
      payload: { target: 'images' },
    });
    expect(allowed.statusCode).toBe(200);
    const body = allowed.json();
    expect(typeof body.ok).toBe('boolean');
    expect(typeof body.imagesRemoved).toBe('number');
    expect(Array.isArray(body.messages)).toBe(true);
    if (process.platform !== 'linux') {
      expect(body.ok).toBe(true);
    }
  });

  it(
    'expõe endpoints de monitoramento (disk, cloudflare, health-checks)',
    async () => {
      const diskRes = await ctx.app.inject({ method: 'GET', url: '/api/monitoring/disk' });
      expect(diskRes.statusCode).toBe(200);
      expect(diskRes.json()).toHaveProperty('mounts');

      const cfRes = await ctx.app.inject({ method: 'GET', url: '/api/monitoring/cloudflare' });
      expect(cfRes.statusCode).toBe(200);
      expect(cfRes.json()).toHaveProperty('mode');

      const hcRes = await ctx.app.inject({ method: 'GET', url: '/api/monitoring/health-checks' });
      expect(hcRes.statusCode).toBe(200);
      expect(Array.isArray(hcRes.json().targets)).toBe(true);
    },
    15_000,
  );

  it('protege ações críticas de host com PIN (process signal, systemd, reboot) e expõe leitura', async () => {
    const procs = await ctx.app.inject({ method: 'GET', url: '/api/host/processes' });
    expect(procs.statusCode).toBe(200);
    expect(procs.json().processes.length).toBeGreaterThan(0);

    const net = await ctx.app.inject({ method: 'GET', url: '/api/host/network' });
    expect(net.statusCode).toBe(200);
    expect(Array.isArray(net.json().interfaces)).toBe(true);

    const blockedSignal = await ctx.app.inject({
      method: 'POST',
      url: '/api/host/processes/99999/signal',
      payload: { signal: 'SIGTERM' },
    });
    expect(blockedSignal.statusCode).toBe(403);
    expect(blockedSignal.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedReboot = await ctx.app.inject({
      method: 'POST',
      url: '/api/host/power/reboot',
      payload: { confirmHostname: 'wrong-host' },
    });
    expect(blockedReboot.statusCode).toBe(403);
    expect(blockedReboot.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('aplica cabeçalhos OWASP (no-store, X-Frame-Options, Referrer-Policy) e protege rotas K8s sensíveis com PIN', async () => {
    const overview = await ctx.app.inject({ method: 'GET', url: '/api/k8s/overview' });
    expect(overview.statusCode).toBe(200);
    expect(overview.headers['cache-control']).toContain('no-store');
    expect(overview.headers['x-frame-options']).toBe('DENY');
    expect(overview.headers['referrer-policy']).toBe('no-referrer');
    expect(overview.headers['x-content-type-options']).toBe('nosniff');

    const blockedReveal = await ctx.app.inject({
      method: 'POST',
      url: '/api/k8s/namespaces/tools/secrets/vmcontrol-auth/reveal',
    });
    expect(blockedReveal.statusCode).toBe(403);
    expect(blockedReveal.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedApply = await ctx.app.inject({
      method: 'POST',
      url: '/api/k8s/yaml/apply',
      payload: { yaml: 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: test\n', dryRun: true },
    });
    expect(blockedApply.statusCode).toBe(403);
    expect(blockedApply.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('protege explorador de arquivos (write/delete/rootMode PIN, traversal) e hubs dinâmicos', async () => {
    const writeNoPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/write',
      payload: { path: '/hello.txt', rootMode: false, content: 'vmcontrol v2 ok' },
    });
    expect(writeNoPin.statusCode).toBe(403);
    expect(writeNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const diffNoPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/k8s/yaml/diff',
      payload: { yaml: 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: test\n' },
    });
    expect(diffNoPin.statusCode).toBe(403);
    expect(diffNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const unitFileNoPin = await ctx.app.inject({
      method: 'GET',
      url: '/api/host/services/vmcontrol.service/file',
    });
    expect(unitFileNoPin.statusCode).toBe(403);
    expect(unitFileNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const snippetNoPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/snippets',
      payload: { name: 'test', command: 'ls -la', category: 'host' },
    });
    expect(snippetNoPin.statusCode).toBe(403);
    expect(snippetNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const alertsEvalNoPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/alerts/evaluate',
    });
    expect(alertsEvalNoPin.statusCode).toBe(403);
    expect(alertsEvalNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const hcRunNoPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/health-checks/run',
    });
    expect(hcRunNoPin.statusCode).toBe(403);
    expect(hcRunNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const mcDlNoPin = await ctx.app.inject({
      method: 'GET',
      url: '/api/apps/minecraft/backups/world_2026-01-01.tar.gz/download',
    });
    expect(mcDlNoPin.statusCode).toBe(403);
    expect(mcDlNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    // Desbloqueia PIN para validar escrita e download
    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const writeRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/write',
      headers: { cookie: cookiePair },
      payload: { path: '/hello.txt', rootMode: false, content: 'vmcontrol v2 ok' },
    });
    expect(writeRes.statusCode).toBe(200);

    const downloadRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/files/download?path=%2Fhello.txt',
    });
    expect(downloadRes.statusCode).toBe(200);
    expect(downloadRes.body).toBe('vmcontrol v2 ok');
    expect(downloadRes.headers['content-disposition']).toContain('attachment');

    const traversal = await ctx.app.inject({
      method: 'GET',
      url: '/api/files/read?path=..%2F..%2Fetc%2Fpasswd',
    });
    expect(traversal.statusCode).toBe(403);

    const rootNoPin = await ctx.app.inject({
      method: 'GET',
      url: '/api/files/list?path=%2F&rootMode=true',
    });
    expect(rootNoPin.statusCode).toBe(403);
    expect(rootNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const deleteNoPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/delete',
      payload: { path: '/hello.txt', rootMode: false },
    });
    expect(deleteNoPin.statusCode).toBe(403);
    expect(deleteNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const rconNoPin = await ctx.app.inject({
      method: 'POST',
      url: '/api/apps/minecraft/rcon',
      payload: { command: 'list' },
    });
    expect(rconNoPin.statusCode).toBe(403);
    expect(rconNoPin.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const projectsRes = await ctx.app.inject({ method: 'GET', url: '/api/apps/projects' });
    expect(projectsRes.statusCode).toBe(200);
    expect(projectsRes.json()).toHaveProperty('projects');
  });

  it('gerencia e-mails autorizados dinamicamente com trava PIN', async () => {
    const blocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/allowed-emails',
      payload: { email: 'novo@example.com' },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const added = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/allowed-emails',
      headers: { cookie: cookiePair },
      payload: { email: 'Novo@Example.com' },
    });
    expect(added.statusCode).toBe(200);
    expect(added.json().emails).toContainEqual(
      expect.objectContaining({
        email: 'novo@example.com',
        source: 'panel',
        isOwner: false,
        removable: true,
        pinConfigured: false,
      }),
    );
    expect(added.json().emails).toContainEqual(
      expect.objectContaining({
        email: 'tester@vmcontrol.local',
        source: 'panel',
        isOwner: true,
        removable: true,
        pinConfigured: true,
      }),
    );

    const resetRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/allowed-emails/novo%40example.com/reset-pin',
      headers: { cookie: cookiePair },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json()).toEqual({ ok: true, email: 'novo@example.com' });

    const removed = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/auth/allowed-emails/novo%40example.com',
      headers: { cookie: cookiePair },
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().emails).toHaveLength(1);
    expect(removed.json().emails[0]).toMatchObject({
      email: 'tester@vmcontrol.local',
      source: 'panel',
      removable: true,
    });
  });

  it('expõe e atualiza preferências globais do painel (Owner + PIN)', async () => {
    const initial = await ctx.app.inject({ method: 'GET', url: '/api/system/preferences' });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      showBeginnerTips: true,
      defaultDeployRuntime: 'auto',
    });

    const blocked = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/preferences',
      payload: { sudoTtlSeconds: 1800 },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const updated = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/preferences',
      headers: { cookie: cookiePair },
      payload: { sudoTtlSeconds: 1800, showBeginnerTips: false, defaultDeployRuntime: 'k3s' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      sudoTtlSeconds: 1800,
      showBeginnerTips: false,
      defaultDeployRuntime: 'k3s',
    });

    const sess = await ctx.app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie: cookiePair },
    });
    expect(sess.json().sudoTtlSeconds).toBe(1800);
  });

  it('responde degradação graciosa do Docker Engine e exige PIN em mutações Docker', async () => {
    const overview = await ctx.app.inject({ method: 'GET', url: '/api/docker/overview' });
    expect(overview.statusCode).toBe(200);
    expect(overview.json()).toHaveProperty('available');
    expect(overview.json()).toHaveProperty('summary');

    const blockedPrune = await ctx.app.inject({
      method: 'POST',
      url: '/api/docker/prune',
      payload: { target: 'images' },
    });
    expect(blockedPrune.statusCode).toBe(403);
    expect(blockedPrune.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedStack = await ctx.app.inject({
      method: 'POST',
      url: '/api/docker/stacks',
      payload: { name: 'demo', composeYaml: 'services:\n  web:\n    image: nginx:alpine\n' },
    });
    expect(blockedStack.statusCode).toBe(403);
    expect(blockedStack.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('expõe top-consumers, histórico SLA de health-checks e gerencia alertas criptografados com PIN', async () => {
    const top = await ctx.app.inject({ method: 'GET', url: '/api/metrics/top-consumers' });
    expect(top.statusCode).toBe(200);
    expect(top.json()).toHaveProperty('processes');
    expect(top.json()).toHaveProperty('pods');

    const hcList = await ctx.app.inject({ method: 'GET', url: '/api/monitoring/health-checks' });
    expect(hcList.statusCode).toBe(200);
    const firstId = hcList.json().targets[0]?.id as string;
    const hcHistory = await ctx.app.inject({
      method: 'GET',
      url: `/api/monitoring/health-checks/${firstId}/history?range=24h`,
    });
    expect(hcHistory.statusCode).toBe(200);
    expect(hcHistory.json()).toMatchObject({ targetId: firstId, range: '24h' });

    const overview = await ctx.app.inject({ method: 'GET', url: '/api/monitoring/alerts' });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().rules.length).toBeGreaterThanOrEqual(7);

    const blockedCh = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/alerts/channels',
      payload: {
        name: 'Discord Ops',
        type: 'discord',
        webhookUrl: 'https://discord.com/api/webhooks/123456/secret-token-abc',
      },
    });
    expect(blockedCh.statusCode).toBe(403);
    expect(blockedCh.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const createdCh = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/alerts/channels',
      headers: { cookie: cookiePair },
      payload: {
        name: 'Discord Ops',
        type: 'discord',
        webhookUrl: 'https://discord.com/api/webhooks/123456/secret-token-abc',
      },
    });
    expect(createdCh.statusCode).toBe(201);
    const chJson = createdCh.json();
    expect(chJson.targetPreview).not.toContain('secret-token-abc');

    const deletedCh = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/monitoring/alerts/channels/${chJson.id}`,
      headers: { cookie: cookiePair },
    });
    expect(deletedCh.statusCode).toBe(200);
  });

  it('expõe Host avançado (system-info, dmesg, intrusions, git hub, self-update) e protege escrita com PIN', async () => {
    const sysInfo = await ctx.app.inject({ method: 'GET', url: '/api/host/system-info' });
    expect(sysInfo.statusCode).toBe(200);
    expect(sysInfo.json()).toHaveProperty('hostname');
    expect(sysInfo.json()).toHaveProperty('keepalive');

    const dmesg = await ctx.app.inject({ method: 'GET', url: '/api/host/dmesg' });
    expect(dmesg.statusCode).toBe(200);
    expect(dmesg.json()).toHaveProperty('oomCount');

    const intrusions = await ctx.app.inject({ method: 'GET', url: '/api/host/network/intrusions' });
    expect(intrusions.statusCode).toBe(200);
    expect(intrusions.json()).toHaveProperty('sshFailedAttempts');

    const selfUpdate = await ctx.app.inject({ method: 'GET', url: '/api/host/self-update/status' });
    expect(selfUpdate.statusCode).toBe(200);
    expect(selfUpdate.json()).toHaveProperty('branch');

    const repos = await ctx.app.inject({ method: 'GET', url: '/api/host/git/repos' });
    expect(repos.statusCode).toBe(200);
    expect(Array.isArray(repos.json())).toBe(true);

    const blockedSelfUpdate = await ctx.app.inject({
      method: 'POST',
      url: '/api/host/self-update/run',
    });
    expect(blockedSelfUpdate.statusCode).toBe(403);
    expect(blockedSelfUpdate.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedUnit = await ctx.app.inject({
      method: 'PUT',
      url: '/api/host/services/file',
      payload: { name: 'demo.service', content: '[Unit]\nDescription=demo\n' },
    });
    expect(blockedUnit.statusCode).toBe(403);
    expect(blockedUnit.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('expõe K8s avançado (insights, jobs) e Docker templates protegendo novas mutações com PIN', async () => {
    const insights = await ctx.app.inject({ method: 'GET', url: '/api/k8s/insights' });
    expect(insights.statusCode).toBe(200);
    expect(insights.json()).toHaveProperty('allocations');
    expect(insights.json()).toHaveProperty('helmReleases');
    expect(insights.json()).toHaveProperty('tlsCertificates');

    const jobs = await ctx.app.inject({ method: 'GET', url: '/api/k8s/jobs' });
    expect(jobs.statusCode).toBe(200);
    expect(Array.isArray(jobs.json())).toBe(true);

    const templates = await ctx.app.inject({ method: 'GET', url: '/api/docker/templates' });
    expect(templates.statusCode).toBe(200);
    expect(templates.json().length).toBeGreaterThanOrEqual(8);

    const blockedKubeconfig = await ctx.app.inject({ method: 'GET', url: '/api/k8s/kubeconfig' });
    expect(blockedKubeconfig.statusCode).toBe(403);
    expect(blockedKubeconfig.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedSqlite = await ctx.app.inject({ method: 'GET', url: '/api/k8s/backup/sqlite' });
    expect(blockedSqlite.statusCode).toBe(403);
    expect(blockedSqlite.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedCreateContainer = await ctx.app.inject({
      method: 'POST',
      url: '/api/docker/containers/create',
      payload: { name: 'demo', image: 'nginx:alpine' },
    });
    expect(blockedCreateContainer.statusCode).toBe(403);
    expect(blockedCreateContainer.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedRegistry = await ctx.app.inject({
      method: 'POST',
      url: '/api/docker/registries/login',
      payload: { server: 'ghcr.io', username: 'user', password: 'secret' },
    });
    expect(blockedRegistry.statusCode).toBe(403);
    expect(blockedRegistry.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('expõe Backups S3/R2, Bancos de Dados e Cloudflare API com proteção PIN e segredos mascarados', async () => {
    const bkpOverview = await ctx.app.inject({ method: 'GET', url: '/api/backups/overview' });
    expect(bkpOverview.statusCode).toBe(200);
    expect(bkpOverview.json().s3.configured).toBe(false);
    expect(bkpOverview.json().policies.length).toBeGreaterThanOrEqual(1);

    const dbList = await ctx.app.inject({ method: 'GET', url: '/api/databases/instances' });
    expect(dbList.statusCode).toBe(200);
    expect(Array.isArray(dbList.json())).toBe(true);

    const cfCfg = await ctx.app.inject({ method: 'GET', url: '/api/monitoring/cloudflare/api/config' });
    expect(cfCfg.statusCode).toBe(200);
    expect(cfCfg.json().configured).toBe(false);

    const blockedS3 = await ctx.app.inject({
      method: 'PUT',
      url: '/api/backups/s3',
      payload: {
        endpoint: 'https://r2.example.com',
        region: 'auto',
        bucket: 'demo-bucket',
        accessKeyId: 'AKIAEXAMPLE123',
        secretAccessKey: 'super-secret-key',
      },
    });
    expect(blockedS3.statusCode).toBe(403);
    expect(blockedS3.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const savedS3 = await ctx.app.inject({
      method: 'PUT',
      url: '/api/backups/s3',
      headers: { cookie: cookiePair },
      payload: {
        provider: 'r2',
        endpoint: 'https://r2.example.com',
        region: 'auto',
        bucket: 'demo-bucket',
        accessKeyId: 'AKIAEXAMPLE123',
        secretAccessKey: 'super-secret-key',
      },
    });
    expect(savedS3.statusCode).toBe(200);
    expect(savedS3.json().configured).toBe(true);
    expect(savedS3.body).not.toContain('super-secret-key');

    // Atualização parcial preservando accessKeyId e secretAccessKey existentes
    const updatedS3 = await ctx.app.inject({
      method: 'PUT',
      url: '/api/backups/s3',
      headers: { cookie: cookiePair },
      payload: {
        provider: 'r2',
        endpoint: 'https://r2.example.com',
        region: 'auto',
        bucket: 'demo-bucket',
        prefix: 'novoprefixo',
      },
    });
    expect(updatedS3.statusCode).toBe(200);
    expect(updatedS3.json().prefix).toBe('novoprefixo');
    expect(updatedS3.json().configured).toBe(true);

    const savedCf = await ctx.app.inject({
      method: 'PUT',
      url: '/api/monitoring/cloudflare/api/config',
      headers: { cookie: cookiePair },
      payload: {
        apiToken: 'cf-super-secret-token-xyz',
        accountId: '0123456789abcdef0123456789abcdef',
        tunnelId: '11111111-2222-3333-4444-555555555555',
        zoneId: 'abcdef0123456789abcdef0123456789',
        zoneName: 'exemplo.com',
      },
    });
    expect(savedCf.statusCode).toBe(200);
    expect(savedCf.json().configured).toBe(true);
    expect(savedCf.body).not.toContain('cf-super-secret-token-xyz');
  });

  it('suporta operações em lote da Mini-IDE (copy, zip, delete) todas protegidas por PIN', async () => {
    const blockedCopy = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/batch',
      payload: { action: 'copy', paths: ['/batch-a.txt'], destinationDir: '/dest-lote', rootMode: false },
    });
    expect(blockedCopy.statusCode).toBe(403);
    expect(blockedCopy.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    await ctx.app.inject({
      method: 'POST',
      url: '/api/files/write',
      headers: { cookie: cookiePair },
      payload: { path: '/batch-a.txt', rootMode: false, content: 'alpha' },
    });
    await ctx.app.inject({
      method: 'POST',
      url: '/api/files/mkdir',
      headers: { cookie: cookiePair },
      payload: { path: '/dest-lote', rootMode: false },
    });

    const copied = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/batch',
      headers: { cookie: cookiePair },
      payload: { action: 'copy', paths: ['/batch-a.txt'], destinationDir: '/dest-lote', rootMode: false },
    });
    expect(copied.statusCode).toBe(200);
    expect(copied.json()).toMatchObject({ action: 'copy', processed: 1, errors: [] });

    const zipped = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/batch/zip',
      payload: { paths: ['/batch-a.txt'], rootMode: false },
    });
    expect(zipped.statusCode).toBe(200);
    expect(zipped.headers['content-type']).toContain('application/zip');

    const blockedDelete = await ctx.app.inject({
      method: 'POST',
      url: '/api/files/batch',
      payload: { action: 'delete', paths: ['/batch-a.txt'], rootMode: false },
    });
    expect(blockedDelete.statusCode).toBe(403);
    expect(blockedDelete.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('expõe App Store & Deploy Guiado (catalog, preview) e protege launch/undeploy com PIN', async () => {
    const cat = await ctx.app.inject({ method: 'GET', url: '/api/deploy/catalog' });
    expect(cat.statusCode).toBe(200);
    expect(cat.json().items.length).toBeGreaterThanOrEqual(8);
    expect(cat.json()).toHaveProperty('runtimes');

    const preview = await ctx.app.inject({
      method: 'POST',
      url: '/api/deploy/preview',
      payload: {
        runtime: 'k3s',
        templateId: 'n8n',
        name: 'demo-n8n',
        namespace: 'apps',
        image: 'n8nio/n8n:latest',
        port: 5678,
        enableStorage: true,
        exposePublic: true,
        publicHostname: 'n8n.exemplo.com',
      },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().files[0].content).toContain('kind: Deployment');
    expect(preview.json().files[0].content).toContain('kind: Ingress');

    const blockedLaunch = await ctx.app.inject({
      method: 'POST',
      url: '/api/deploy/launch',
      payload: {
        runtime: 'k3s',
        templateId: 'n8n',
        name: 'demo-n8n',
        image: 'n8nio/n8n:latest',
        port: 5678,
      },
    });
    expect(blockedLaunch.statusCode).toBe(403);
    expect(blockedLaunch.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('expõe operações Zero-SSH (postura, identidade SSH) e protege mutações com PIN', async () => {
    const posture = await ctx.app.inject({ method: 'GET', url: '/api/host/network/security-posture' });
    expect(posture.statusCode).toBe(200);
    expect(posture.json()).toHaveProperty('sshPort');
    expect(posture.json()).toHaveProperty('warnings');
    expect(posture.json()).toHaveProperty('loginUsers');

    const sshId = await ctx.app.inject({ method: 'GET', url: '/api/host/network/ssh-identity' });
    expect(sshId.statusCode).toBe(200);
    expect(sshId.json()).toHaveProperty('exists');
    expect(sshId.json()).toHaveProperty('knownHosts');

    const blockedCronEdit = await ctx.app.inject({
      method: 'PUT',
      url: '/api/host/cron/0',
      payload: { schedule: '0 3 * * *', command: 'echo ok' },
    });
    expect(blockedCronEdit.statusCode).toBe(403);
    expect(blockedCronEdit.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedBan = await ctx.app.inject({
      method: 'POST',
      url: '/api/host/network/fail2ban/ban',
      payload: { jail: 'sshd', ip: '192.0.2.10' },
    });
    expect(blockedBan.statusCode).toBe(403);
    expect(blockedBan.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedGenKey = await ctx.app.inject({
      method: 'POST',
      url: '/api/host/network/ssh-identity/generate',
    });
    expect(blockedGenKey.statusCode).toBe(403);
    expect(blockedGenKey.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedCordon = await ctx.app.inject({
      method: 'POST',
      url: '/api/k8s/nodes/oracle-arm/cordon',
      payload: { unschedulable: true },
    });
    expect(blockedCordon.statusCode).toBe(403);
    expect(blockedCordon.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });

  it('gerencia conexões de Buckets S3/Garage com cofre criptografado e trava PIN', async () => {
    const empty = await ctx.app.inject({ method: 'GET', url: '/api/buckets/connections' });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual([]);

    const blocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/buckets/connections',
      payload: {
        name: 'Garage Faculdade',
        provider: 'garage',
        endpoint: 's3.faculdade.edu.br',
        port: 3900,
        useSsl: true,
        region: 'garage',
        bucket: 'rotardv',
        accessKeyId: 'GK12345678',
        secretAccessKey: 'super-secret',
      },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const created = await ctx.app.inject({
      method: 'POST',
      url: '/api/buckets/connections',
      headers: { cookie: cookiePair },
      payload: {
        name: 'Garage Faculdade',
        provider: 'garage',
        endpoint: 's3.faculdade.edu.br',
        port: 3900,
        useSsl: true,
        publicUrl: 'https://cdn.faculdade.edu.br/rotardv',
        region: 'garage',
        bucket: 'rotardv',
        accessKeyId: 'GK1234567890',
        secretAccessKey: 'super-secret-value',
        forcePathStyle: true,
        allowInsecureTls: false,
        readOnly: false,
      },
    });
    expect(created.statusCode).toBe(200);
    const body = created.json();
    expect(body).toMatchObject({
      name: 'Garage Faculdade',
      provider: 'garage',
      bucket: 'rotardv',
      resolvedEndpointUrl: 'https://s3.faculdade.edu.br:3900',
      hasSecretKey: true,
    });
    expect(body.secretAccessKey).toBeUndefined();

    const presign = await ctx.app.inject({
      method: 'POST',
      url: `/api/buckets/${body.id}/presign`,
      headers: { cookie: cookiePair },
      payload: { key: 'comprovantes/nota.pdf', expiresInSeconds: 600 },
    });
    expect(presign.statusCode).toBe(200);
    expect(presign.json().url).toContain(
      'https://s3.faculdade.edu.br:3900/rotardv/comprovantes/nota.pdf?',
    );

    const deleted = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/buckets/connections/${body.id}`,
      headers: { cookie: cookiePair },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ ok: true });
  });

  it('expõe status do MongoDB do painel e endpoints Cloudflare Command Center protegendo escrita com PIN', async () => {
    const dbStatus = await ctx.app.inject({ method: 'GET', url: '/api/system/database' });
    expect(dbStatus.statusCode).toBe(200);
    expect(dbStatus.json()).toMatchObject({
      status: 'disabled',
      source: 'disabled',
    });
    expect(dbStatus.json().collections.length).toBeGreaterThanOrEqual(8);

    const blockedSwitch = await ctx.app.inject({
      method: 'POST',
      url: '/api/system/database/switch',
      payload: { uri: 'mongodb://127.0.0.1:27017/vmcontrol' },
    });
    expect(blockedSwitch.statusCode).toBe(403);
    expect(blockedSwitch.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const cfAnalytics = await ctx.app.inject({
      method: 'GET',
      url: '/api/monitoring/cloudflare/api/analytics?range=24h',
    });
    expect(cfAnalytics.statusCode).toBe(200);
    expect(cfAnalytics.json()).toMatchObject({ configured: false, range: '24h' });

    const cfZone = await ctx.app.inject({
      method: 'GET',
      url: '/api/monitoring/cloudflare/api/zone-settings',
    });
    expect(cfZone.statusCode).toBe(200);
    expect(cfZone.json()).toMatchObject({ configured: false });

    const cfAccess = await ctx.app.inject({
      method: 'GET',
      url: '/api/monitoring/cloudflare/api/access/apps',
    });
    expect(cfAccess.statusCode).toBe(200);
    expect(cfAccess.json()).toMatchObject({ configured: false, apps: [] });

    const cfFw = await ctx.app.inject({
      method: 'GET',
      url: '/api/monitoring/cloudflare/api/firewall/rules',
    });
    expect(cfFw.statusCode).toBe(200);
    expect(cfFw.json()).toMatchObject({ configured: false, rules: [] });

    const blockedPurge = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/cloudflare/api/cache/purge',
      payload: { purgeEverything: true },
    });
    expect(blockedPurge.statusCode).toBe(403);
    expect(blockedPurge.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const sysStatus = await ctx.app.inject({ method: 'GET', url: '/api/system/status' });
    expect(sysStatus.statusCode).toBe(200);
    expect(sysStatus.json()).toMatchObject({
      authMode: 'dev',
      panelServiceName: 'vmcontrol.service',
    });
    expect(sysStatus.json().capabilities).toHaveProperty('systemd');

    const discover = await ctx.app.inject({
      method: 'GET',
      url: '/api/monitoring/health-checks/discover',
    });
    expect(discover.statusCode).toBe(200);
    expect(Array.isArray(discover.json().candidates)).toBe(true);
  });

  it('suporta AUTH_MODE=local completo (setup inicial, login, cookie, troca de senha e logout)', async () => {
    const localTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmc-local-mode-'));
    try {
      const localEnv = loadEnv({
        NODE_ENV: 'test',
        AUTH_MODE: 'local',
        DEV_AUTH_BYPASS: 'false',
        PUBLIC_ORIGIN: 'http://localhost:3006',
        SUDO_COOKIE_SECRET: 'test-local-mode-secret-key-0123456789abcdef',
        LOCAL_SECURITY_STORE: path.join(localTmpDir, 'security.json'),
        PANEL_SERVICE_NAME: 'meu-painel',
      });
      const localCtx = await buildApp(localEnv, { logger: false });
      try {
        const status1 = await localCtx.app.inject({ method: 'GET', url: '/api/auth/local/status' });
        expect(status1.statusCode).toBe(200);
        expect(status1.json()).toEqual({
          authMode: 'local',
          setupRequired: true,
          authenticated: false,
          email: null,
        });

        const unauthSession = await localCtx.app.inject({ method: 'GET', url: '/api/auth/session' });
        expect(unauthSession.statusCode).toBe(401);

        const setupRes = await localCtx.app.inject({
          method: 'POST',
          url: '/api/auth/local/setup',
          payload: { email: 'owner@example.com', password: 'PasswordForte123!' },
        });
        expect(setupRes.statusCode).toBe(200);
        const setupCookieRaw = setupRes.headers['set-cookie'];
        const setupCookie = (Array.isArray(setupCookieRaw) ? setupCookieRaw[0]! : String(setupCookieRaw)).split(';')[0]!;

        const sessionRes = await localCtx.app.inject({
          method: 'GET',
          url: '/api/auth/session',
          headers: { cookie: setupCookie },
        });
        expect(sessionRes.statusCode).toBe(200);
        expect(sessionRes.json()).toMatchObject({
          authenticated: true,
          email: 'owner@example.com',
          authMode: 'local',
          isOwner: true,
        });

        const sysRes = await localCtx.app.inject({
          method: 'GET',
          url: '/api/system/status',
          headers: { cookie: setupCookie },
        });
        expect(sysRes.statusCode).toBe(200);
        expect(sysRes.json()).toMatchObject({
          authMode: 'local',
          panelServiceName: 'meu-painel.service',
        });

        const changePwd = await localCtx.app.inject({
          method: 'POST',
          url: '/api/auth/local/change-password',
          headers: { cookie: setupCookie },
          payload: { currentPassword: 'PasswordForte123!', newPassword: 'NovaPassword456!' },
        });
        expect(changePwd.statusCode).toBe(200);

        // Cookie antigo invalidado após troca de senha
        const oldCookieCheck = await localCtx.app.inject({
          method: 'GET',
          url: '/api/auth/session',
          headers: { cookie: setupCookie },
        });
        expect(oldCookieCheck.statusCode).toBe(401);

        // Novo login funciona com a nova senha
        const loginRes = await localCtx.app.inject({
          method: 'POST',
          url: '/api/auth/local/login',
          payload: { email: 'owner@example.com', password: 'NovaPassword456!' },
        });
        expect(loginRes.statusCode).toBe(200);
      } finally {
        await localCtx.app.close();
      }
    } finally {
      fs.rmSync(localTmpDir, { recursive: true, force: true });
    }
  });

  it('expõe Status Page pública opt-in, auto-remediação validada, webhooks HMAC, central de logs e config export/import', async () => {
    // 1. Public Status Page começa desativada e acessível sem login
    const pub1 = await ctx.app.inject({ method: 'GET', url: '/api/public/status' });
    expect(pub1.statusCode).toBe(200);
    expect(pub1.json()).toMatchObject({ enabled: false, services: [] });

    // Configura PIN e desbloqueia modo sudo
    await ctx.app.inject({ method: 'POST', url: '/api/auth/pin/setup', payload: { pin: '654321' } });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    // Ativa Status Page
    const spPut = await ctx.app.inject({
      method: 'PUT',
      url: '/api/monitoring/status-page/config',
      headers: { cookie: cookiePair },
      payload: { enabled: true, title: 'Status Prod', subtitle: 'Tudo ok' },
    });
    expect(spPut.statusCode).toBe(200);
    expect(spPut.json()).toMatchObject({ enabled: true, title: 'Status Prod' });

    const pub2 = await ctx.app.inject({ method: 'GET', url: '/api/public/status' });
    expect(pub2.statusCode).toBe(200);
    expect(pub2.json()).toMatchObject({ enabled: true, title: 'Status Prod' });

    // 2. Auto-remediação bloqueia unit crítica (ssh.service) e aceita ação segura (disk_journal_vacuum)
    const badRule = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/alerts/rules',
      headers: { cookie: cookiePair },
      payload: {
        name: 'Regra Perigosa',
        metric: 'systemd_unit_failed',
        remediation: { enabled: true, action: 'systemd_restart', target: 'ssh.service' },
      },
    });
    expect(badRule.statusCode).toBe(400);

    const goodRule = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/alerts/rules',
      headers: { cookie: cookiePair },
      payload: {
        name: 'Disco 90% Auto-Limpeza',
        metric: 'disk_percent',
        threshold: 90,
        remediation: {
          enabled: true,
          action: 'disk_journal_vacuum',
          cooldownMinutes: 30,
          maxExecutionsPerDay: 2,
        },
      },
    });
    expect(goodRule.statusCode).toBe(201);
    expect(goodRule.json().remediation).toMatchObject({
      enabled: true,
      action: 'disk_journal_vacuum',
    });

    // 3. Webhook de Auto-Deploy (self_panel_update) valida assinatura GitHub HMAC-SHA256
    const createWh = await ctx.app.inject({
      method: 'POST',
      url: '/api/host/git/webhooks',
      headers: { cookie: cookiePair },
      payload: {
        name: 'Auto-Update Painel',
        repoName: '__self__',
        provider: 'github',
        branch: 'main',
        postActionType: 'self_panel_update',
      },
    });
    expect(createWh.statusCode).toBe(201);
    const { webhook, secret } = createWh.json() as {
      webhook: { id: string; webhookPath: string };
      secret: string;
    };

    // Assinatura inválida rejeitada (401)
    const badWhCall = await ctx.app.inject({
      method: 'POST',
      url: webhook.webhookPath,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'ping',
        'x-hub-signature-256': 'sha256=' + '0'.repeat(64),
      },
      payload: JSON.stringify({ zen: 'test' }),
    });
    expect(badWhCall.statusCode).toBe(401);

    // Ping GitHub com HMAC válido aceito (200 pong: true)
    const pingRaw = JSON.stringify({ zen: 'keep it safe' });
    const pingSig = `sha256=${crypto.createHmac('sha256', secret).update(pingRaw, 'utf8').digest('hex')}`;
    const goodWhCall = await ctx.app.inject({
      method: 'POST',
      url: webhook.webhookPath,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'ping',
        'x-hub-signature-256': pingSig,
      },
      payload: pingRaw,
    });
    expect(goodWhCall.statusCode).toBe(200);
    expect(goodWhCall.json()).toMatchObject({ accepted: true, pong: true });

    // 4. Central de Logs Unificada
    const logSources = await ctx.app.inject({ method: 'GET', url: '/api/logs/sources' });
    expect(logSources.statusCode).toBe(200);
    expect(Array.isArray(logSources.json().sources)).toBe(true);

    // 5. Export & Import criptografado da configuração (exige PIN + Owner)
    const expBlocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/system/config/export',
      payload: { passphrase: 'minha-passphrase-segura-123', includeSecrets: false },
    });
    expect(expBlocked.statusCode).toBe(403);

    const expOk = await ctx.app.inject({
      method: 'POST',
      url: '/api/system/config/export',
      headers: { cookie: cookiePair },
      payload: { passphrase: 'minha-passphrase-segura-123', includeSecrets: true },
    });
    expect(expOk.statusCode).toBe(200);
    const { bundle } = expOk.json();

    const prevOk = await ctx.app.inject({
      method: 'POST',
      url: '/api/system/config/import/preview',
      headers: { cookie: cookiePair },
      payload: { passphrase: 'minha-passphrase-segura-123', bundle },
    });
    expect(prevOk.statusCode).toBe(200);
    expect(prevOk.json().counts.webhooks).toBe(1);
    expect(prevOk.json().counts.statusPage).toBe(true);
  });

  it('isola hermeticamente o subdomínio público dedicado da Status Page (zero exposição do painel)', async () => {
    await ctx.app.inject({ method: 'POST', url: '/api/auth/pin/setup', payload: { pin: '654321' } });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    // 1. Trava anti-lockout impede usar o domínio principal do painel como publicHost
    const sameHostErr = await ctx.app.inject({
      method: 'PUT',
      url: '/api/monitoring/status-page/config',
      headers: { cookie: cookiePair },
      payload: { enabled: true, publicHost: 'luisfelipe.dpdns.org' },
    });
    expect(sameHostErr.statusCode).toBe(400);

    // 2. Contexto sugere automaticamente status.luisfelipe.dpdns.org
    const ctxRes = await ctx.app.inject({ method: 'GET', url: '/api/monitoring/status-page/context' });
    expect(ctxRes.statusCode).toBe(200);
    expect(ctxRes.json()).toMatchObject({
      suggestedBaseDomain: 'luisfelipe.dpdns.org',
      suggestedStatusHost: 'status.luisfelipe.dpdns.org',
      adminHost: 'luisfelipe.dpdns.org',
    });

    // 3. Configura subdomínio dedicado e oculta hosts dos serviços por padrão
    const saveOk = await ctx.app.inject({
      method: 'PUT',
      url: '/api/monitoring/status-page/config',
      headers: { cookie: cookiePair },
      payload: {
        enabled: true,
        publicHost: 'status.luisfelipe.dpdns.org',
        title: 'Status Oficial',
        subtitle: 'Disponibilidade ao vivo',
        showServiceHosts: false,
      },
    });
    expect(saveOk.statusCode).toBe(200);

    // 4. Raiz / no subdomínio dedicado serve HTML autocontido sem NENHUMA string/asset do painel admin
    const rootRes = await ctx.app.inject({
      method: 'GET',
      url: '/',
      headers: { host: 'status.luisfelipe.dpdns.org' },
    });
    expect(rootRes.statusCode).toBe(200);
    expect(rootRes.headers['content-type']).toContain('text/html');
    expect(rootRes.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(rootRes.headers['x-frame-options']).toBe('DENY');
    expect(String(rootRes.headers['content-security-policy'])).toContain("default-src 'none'");
    expect(String(rootRes.headers['content-security-policy'])).toContain('nonce-');
    expect(rootRes.body).toContain('Status Oficial');
    expect(rootRes.body).not.toContain('VM Control');
    expect(rootRes.body).not.toContain('/assets/');
    expect(rootRes.headers['set-cookie']).toBeUndefined();

    // /status redireciona para / e /favicon.svg + /api/public/status funcionam
    const redir = await ctx.app.inject({
      method: 'GET',
      url: '/status',
      headers: { host: 'status.luisfelipe.dpdns.org' },
    });
    expect(redir.statusCode).toBe(302);
    expect(redir.headers.location).toBe('/');

    const fav = await ctx.app.inject({
      method: 'GET',
      url: '/favicon.svg',
      headers: { host: 'status.luisfelipe.dpdns.org' },
    });
    expect(fav.statusCode).toBe(200);
    expect(fav.headers['content-type']).toContain('image/svg+xml');

    const pubApi = await ctx.app.inject({
      method: 'GET',
      url: '/api/public/status',
      headers: { host: 'status.luisfelipe.dpdns.org' },
    });
    expect(pubApi.statusCode).toBe(200);
    expect(pubApi.json()).toMatchObject({ enabled: true, title: 'Status Oficial' });

    // 5. TODAS as rotas administrativas, APIs internas e assets estáticos retornam 404 opaco no host público
    for (const blockedPath of [
      '/api/auth/session',
      '/api/system/status',
      '/api/health',
      '/api/k8s/overview',
      '/settings',
      '/host/terminal',
      '/assets/index.js',
      '/sw.js',
    ]) {
      const r = await ctx.app.inject({
        method: 'GET',
        url: blockedPath,
        headers: { host: 'status.luisfelipe.dpdns.org' },
      });
      expect(r.statusCode, `Esperava 404 em ${blockedPath}`).toBe(404);
      expect(r.body).toBe('Not Found');
    }

    // 6. Métodos mutantes (POST/PUT/DELETE) retornam 405
    const postBlocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      headers: { host: 'status.luisfelipe.dpdns.org' },
      payload: { pin: '999999' },
    });
    expect(postBlocked.statusCode).toBe(405);

    // 7. Quando desativada, até / retorna 404 (nunca cai no painel admin!)
    await ctx.app.inject({
      method: 'PUT',
      url: '/api/monitoring/status-page/config',
      headers: { cookie: cookiePair },
      payload: { enabled: false },
    });
    const disabledRoot = await ctx.app.inject({
      method: 'GET',
      url: '/',
      headers: { host: 'status.luisfelipe.dpdns.org' },
    });
    expect(disabledRoot.statusCode).toBe(404);

    // 8. Domínio administrativo principal continua operando normalmente
    const adminRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/system/status',
      headers: { host: 'luisfelipe.dpdns.org' },
    });
    expect(adminRes.statusCode).toBe(200);
  });

  it('expõe integração Oracle Cloud (OCI) com cofre AES-256-GCM, geração de chave RSA e proteção Owner+PIN', async () => {
    const cfgBefore = await ctx.app.inject({ method: 'GET', url: '/api/oci/config' });
    expect(cfgBefore.statusCode).toBe(200);
    expect(cfgBefore.json()).toMatchObject({ configured: false, hasPrivateKey: false });

    const summaryBefore = await ctx.app.inject({ method: 'GET', url: '/api/oci/summary' });
    expect(summaryBefore.statusCode).toBe(200);
    expect(summaryBefore.json()).toMatchObject({ configured: false, isAlwaysFreeZero: true });

    // Mutações exigem PIN
    const blockedGen = await ctx.app.inject({ method: 'POST', url: '/api/oci/keypair/generate' });
    expect(blockedGen.statusCode).toBe(403);
    expect(blockedGen.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    expect(unlock.statusCode).toBe(200);
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    // Gera chave RSA-2048 no cofre sem expor privateKeyPem na resposta
    const gen = await ctx.app.inject({
      method: 'POST',
      url: '/api/oci/keypair/generate',
      headers: { cookie: cookiePair },
    });
    expect(gen.statusCode).toBe(200);
    const genBody = gen.json();
    expect(genBody.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(genBody.fingerprint).toMatch(/^(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/);
    expect(genBody.privateKeyPem).toBeUndefined();

    // Salva configuração usando a chave pendente gerada
    const saved = await ctx.app.inject({
      method: 'PUT',
      url: '/api/oci/config',
      headers: { cookie: cookiePair },
      payload: {
        tenancyOcid: 'ocid1.tenancy.oc1..aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        userOcid: 'ocid1.user.oc1..bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        region: 'sa-saopaulo-1',
        fingerprint: genBody.fingerprint,
        usePendingKey: true,
        currencyHint: 'BRL',
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({
      configured: true,
      region: 'sa-saopaulo-1',
      fingerprint: genBody.fingerprint,
      hasPrivateKey: true,
    });
    expect(saved.json().privateKeyPem).toBeUndefined();

    // Remove credenciais
    const del = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/oci/config',
      headers: { cookie: cookiePair },
    });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ ok: true });
  });

  it('expõe Manutenção de Alertas, Radar de Imagens e Proxy Reverso protegendo mutações com PIN', async () => {
    // Leitura sem PIN funciona com degradação graciosa
    const imgOverview = await ctx.app.inject({
      method: 'GET',
      url: '/api/monitoring/image-updates',
    });
    expect(imgOverview.statusCode).toBe(200);
    expect(imgOverview.json()).toMatchObject({
      summary: { total: 0, updatesAvailable: 0 },
      items: [],
    });

    const proxyOverview = await ctx.app.inject({
      method: 'GET',
      url: '/api/host/proxy/overview',
    });
    expect(proxyOverview.statusCode).toBe(200);
    expect(proxyOverview.json()).toHaveProperty('available');
    expect(Array.isArray(proxyOverview.json().engines)).toBe(true);

    // Mutações exigem PIN
    const blockedMaint = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/alerts/maintenance',
      payload: { reason: 'Deploy teste', durationMinutes: 30, showOnStatusPage: true },
    });
    expect(blockedMaint.statusCode).toBe(403);
    expect(blockedMaint.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedApply = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/image-updates/apply',
      payload: {
        source: 'k3s',
        namespace: 'apps',
        workloadKind: 'deployment',
        workloadName: 'demo',
        image: 'nginx:latest',
      },
    });
    expect(blockedApply.statusCode).toBe(403);
    expect(blockedApply.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedReload = await ctx.app.inject({
      method: 'POST',
      url: '/api/host/proxy/reload',
      payload: { engine: 'caddy' },
    });
    expect(blockedReload.statusCode).toBe(403);
    expect(blockedReload.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    // Desbloqueia PIN e cria + remove janela de manutenção
    await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/pin/setup',
      payload: { pin: '654321' },
    });
    const unlock = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/sudo/unlock',
      payload: { pin: '654321' },
    });
    const setCookie = unlock.headers['set-cookie'];
    const cookiePair = (Array.isArray(setCookie) ? setCookie[0]! : String(setCookie)).split(';')[0]!;

    const createdMaint = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/alerts/maintenance',
      headers: { cookie: cookiePair },
      payload: { reason: 'Janela de teste E2E', durationMinutes: 30, showOnStatusPage: true },
    });
    expect(createdMaint.statusCode).toBe(201);
    const mwId = createdMaint.json().id as string;
    expect(mwId).toBeTruthy();

    const overviewWithMaint = await ctx.app.inject({
      method: 'GET',
      url: '/api/monitoring/alerts',
    });
    expect(overviewWithMaint.statusCode).toBe(200);
    expect(overviewWithMaint.json().activeMaintenance?.id).toBe(mwId);

    const deletedMaint = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/monitoring/alerts/maintenance/${mwId}`,
      headers: { cookie: cookiePair },
    });
    expect(deletedMaint.statusCode).toBe(200);
    expect(deletedMaint.json()).toEqual({ ok: true });
  });

  it('expõe /api/map genérico, layouts de usuário, Garage/S3 accounts, start-plan e modelo ER com trava PIN', async () => {
    const mapRes = await ctx.app.inject({ method: 'GET', url: '/api/map' });
    expect(mapRes.statusCode).toBe(200);
    const mapBody = mapRes.json() as {
      nodes: Array<{ name: string }>;
      edges: unknown[];
      findings: unknown[];
      unavailable: string[];
    };
    expect(Array.isArray(mapBody.nodes)).toBe(true);
    expect(Array.isArray(mapBody.edges)).toBe(true);
    expect(Array.isArray(mapBody.findings)).toBe(true);
    expect(Array.isArray(mapBody.unavailable)).toBe(true);
    const names = mapBody.nodes.map((n) => n.name);
    expect(names).not.toContain('VPS Oracle');
    expect(names).not.toContain('VPS Manager');

    const getOverviewLayout = await ctx.app.inject({
      method: 'GET',
      url: '/api/system/overview-layout',
    });
    expect(getOverviewLayout.statusCode).toBe(200);
    expect(getOverviewLayout.json()).toEqual({ widgets: null });

    const putOverviewLayout = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/overview-layout',
      payload: { widgets: [{ id: 'cpu', size: 1 }] },
    });
    expect(putOverviewLayout.statusCode).toBe(503);

    const getSidebarLayout = await ctx.app.inject({
      method: 'GET',
      url: '/api/system/sidebar-layout',
    });
    expect(getSidebarLayout.statusCode).toBe(200);
    expect(getSidebarLayout.json()).toEqual({ hidden: null });

    const putSidebarLayout = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/sidebar-layout',
      payload: { hidden: ['docker'] },
    });
    expect(putSidebarLayout.statusCode).toBe(503);

    const getAppearance = await ctx.app.inject({
      method: 'GET',
      url: '/api/system/appearance',
    });
    expect(getAppearance.statusCode).toBe(200);
    expect(getAppearance.json()).toEqual({ appearance: null });

    const invalidAppearance = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/appearance',
      payload: {
        appearance: { mode: 'dark', palette: 'neon-invalido', surfaceStyle: 'cards', radius: 'default' },
      },
    });
    expect(invalidAppearance.statusCode).toBe(400);

    const putAppearance = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/appearance',
      payload: {
        appearance: { mode: 'dark', palette: 'nord', surfaceStyle: 'classic', radius: 'rounded' },
      },
    });
    expect(putAppearance.statusCode).toBe(503);

    const invalidCustomHex = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/appearance',
      payload: {
        appearance: {
          mode: 'dark',
          palette: 'custom',
          surfaceStyle: 'cards',
          radius: 'default',
          customTheme: {
            background: 'vermelho',
            card: '#111116',
            foreground: '#f4f4f6',
            mutedForeground: '#a0a0ab',
            primary: '#38bdf8',
            accent: '#1e293b',
            border: '#22222a',
            radiusPx: 10,
          },
        },
      },
    });
    expect(invalidCustomHex.statusCode).toBe(400);

    const validCustomAppearance = await ctx.app.inject({
      method: 'PUT',
      url: '/api/system/appearance',
      payload: {
        appearance: {
          mode: 'dark',
          palette: 'custom',
          surfaceStyle: 'cards',
          radius: 'default',
          contentWidth: 'standard',
          density: 'comfortable',
          fontFamily: 'mono',
          sidebarStyle: 'solid',
          barStyle: 'emerald',
          customTheme: {
            background: '#0c0c0f',
            card: '#111116',
            foreground: '#f4f4f6',
            mutedForeground: '#a0a0ab',
            primary: '#38bdf8',
            accent: '#1e293b',
            border: '#22222a',
            radiusPx: 12,
          },
        },
      },
    });
    expect(validCustomAppearance.statusCode).toBe(503);

    const garageServers = await ctx.app.inject({ method: 'GET', url: '/api/garage/servers' });
    expect(garageServers.statusCode).toBe(200);
    expect(garageServers.json()).toEqual([]);

    const blockedGarageCreate = await ctx.app.inject({
      method: 'POST',
      url: '/api/garage/servers',
      payload: {
        name: 'Garage Test',
        adminUrl: 'https://garage-admin.example.com',
        adminToken: 'token-123',
        s3Url: 'https://s3.example.com',
        region: 'garage',
      },
    });
    expect(blockedGarageCreate.statusCode).toBe(403);
    expect(blockedGarageCreate.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const s3Accounts = await ctx.app.inject({ method: 'GET', url: '/api/s3-accounts' });
    expect(s3Accounts.statusCode).toBe(200);
    expect(s3Accounts.json()).toEqual([]);

    const blockedS3Create = await ctx.app.inject({
      method: 'POST',
      url: '/api/s3-accounts',
      payload: {
        name: 'R2 Test',
        provider: 'r2',
        endpoint: 'https://acct.r2.cloudflarestorage.com',
        region: 'auto',
        accessKeyId: 'AKIA123',
        secretAccessKey: 'SECRET123',
      },
    });
    expect(blockedS3Create.statusCode).toBe(403);
    expect(blockedS3Create.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const startPlan = await ctx.app.inject({
      method: 'GET',
      url: '/api/k8s/workloads/deployment/default/demo/start-plan',
    });
    expect(startPlan.statusCode).toBe(200);
    expect(startPlan.json()).toEqual({ dependencies: [], missing: [] });

    const blockedStart = await ctx.app.inject({
      method: 'POST',
      url: '/api/k8s/workloads/deployment/default/demo/start',
      payload: { action: 'scale', replicas: 1, dependencies: [], disks: [] },
    });
    expect(blockedStart.statusCode).toBe(403);
    expect(blockedStart.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedModel = await ctx.app.inject({
      method: 'GET',
      url: '/api/databases/instances/demo/model?db=app',
    });
    expect(blockedModel.statusCode).toBe(403);
    expect(blockedModel.json()).toMatchObject({ code: 'SUDO_REQUIRED' });

    const blockedCfBlueprintImport = await ctx.app.inject({
      method: 'POST',
      url: '/api/monitoring/cloudflare/api/blueprint/import',
      payload: {
        blueprint: {
          schemaVersion: 1,
          exportedAt: new Date().toISOString(),
          templatized: true,
          sourceDomainHint: null,
          tunnel: { routes: [], catchAllService: 'http_status:404', warpRoutingEnabled: null },
          dnsRecords: [],
          zoneSettings: null,
          accessApps: [],
          firewallRules: [],
          wafRules: [],
          warnings: [],
        },
        mode: 'merge',
        sections: ['tunnelRoutes'],
      },
    });
    expect(blockedCfBlueprintImport.statusCode).toBe(403);
    expect(blockedCfBlueprintImport.json()).toMatchObject({ code: 'SUDO_REQUIRED' });
  });
});
