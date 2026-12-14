import { describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../../domain/errors/app-error.js';
import { AlertsService } from './alerts.service.js';

function createMemoryVault() {
  const store = new Map<string, unknown>();
  return {
    getSource: () => 'memory' as const,
    getSecret: async <T>(key: string, fallback: T): Promise<T> =>
      store.has(key) ? (store.get(key) as T) : fallback,
    setSecret: async (key: string, value: unknown): Promise<void> => {
      store.set(key, value);
    },
  };
}

function buildTestAlertsService(overrides?: {
  cpuPercent?: number | null;
  tlsDaysRemaining?: number | null;
  dockerUnhealthy?: boolean;
  oomLines?: string[];
}) {
  const vault = createMemoryVault();
  const invalidatePublicStatusCache = vi.fn();
  let cpuVal: number | null = overrides?.cpuPercent ?? 95;
  let oomLines = overrides?.oomLines ?? [];

  const service = new AlertsService({
    mongo: { isConnected: () => false } as never,
    vault: vault as never,
    metrics: {
      getLatest: async () =>
        cpuVal === null
          ? null
          : {
              ts: new Date().toISOString(),
              cpu: { totalPercent: cpuVal, cores: [] },
              memory: {
                totalBytes: 1000,
                usedBytes: 500,
                usedPercent: 50,
                swapTotalBytes: 0,
                swapUsedBytes: 0,
              },
              disk: { totalBytes: 1000, usedBytes: 400, usedPercent: 40, readBytesPerSec: 0, writeBytesPerSec: 0 },
              network: { rxBytesPerSec: 0, txBytesPerSec: 0 },
              loadAvg: [0.1, 0.1, 0.1],
              uptimeSeconds: 3600,
            },
    } as never,
    healthChecks: {
      invalidatePublicStatusCache,
      listWithStatus: async () => ({
        source: 'memory',
        targets: [
          {
            id: 'hc-1',
            name: 'API Prod',
            url: 'https://api.example.com',
            enabled: true,
            publicVisible: true,
            latest: { ts: new Date().toISOString(), ok: true, statusCode: 200, latencyMs: 42, error: null },
            uptime24hPercent: 100,
            avgLatencyMs: 42,
            tlsDaysRemaining: overrides?.tlsDaysRemaining ?? 5,
            tlsExpiresAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
            tlsIssuer: "Let's Encrypt",
            history: [],
          },
        ],
      }),
    } as never,
    cloudflare: {
      getStatus: async () => ({ mode: 'unavailable', healthy: false, activeConnections: 0 }),
    } as never,
    systemd: { listUnits: async () => [] } as never,
    k8sWorkloads: { listPods: async () => [] } as never,
    networkSecurity: { getOverview: async () => ({ recentLogins: [] }) } as never,
    docker: {
      getOverview: async () => ({ available: true }),
      listContainers: async () =>
        overrides?.dockerUnhealthy
          ? [
              {
                id: 'abc123def456',
                name: 'api-worker',
                image: 'org/api:latest',
                state: 'running',
                status: 'Up 2 hours (unhealthy)',
              },
            ]
          : [],
    } as never,
    hostSystem: {
      getDmesg: async () => ({
        entries: oomLines.map((message, i) => ({
          ts: String(i),
          level: 'err',
          message,
        })),
      }),
    } as never,
  });

  return {
    service,
    invalidatePublicStatusCache,
    setCpu: (v: number | null) => {
      cpuVal = v;
    },
    setOomLines: (lines: string[]) => {
      oomLines = lines;
    },
  };
}

describe('AlertsService — Manutenção, novas métricas, canais e resiliência', () => {
  it('rejeita cabeçalhos HTTP reservados em webhooks e valida Slack/ntfy/SMTP', async () => {
    const { service } = buildTestAlertsService();

    await expect(
      service.createChannel({
        name: 'Webhook Malicioso',
        type: 'webhook',
        enabled: true,
        webhookUrl: 'https://hooks.example.com/alert',
        webhookHeaderName: 'Host',
        webhookHeaderValue: 'evil.com',
      }),
    ).rejects.toThrow(ValidationError);

    await expect(
      service.createChannel({
        name: 'Slack Inválido',
        type: 'slack',
        enabled: true,
        webhookUrl: 'https://evil.example.com/services/123',
      }),
    ).rejects.toThrow(ValidationError);

    const ntfy = await service.createChannel({
      name: 'Celular ntfy',
      type: 'ntfy',
      enabled: true,
      ntfyServerUrl: 'https://ntfy.sh',
      ntfyTopic: 'vmcontrol-ops-alerts',
    });
    expect(ntfy.type).toBe('ntfy');
    expect(ntfy.targetPreview).toBe('https://ntfy.sh/vmcontrol-ops-alerts');

    const mail = await service.createChannel({
      name: 'Email Ops',
      type: 'email',
      enabled: true,
      smtpHost: 'smtp.resend.com',
      smtpPort: 587,
      smtpFrom: 'alertas@example.com',
      smtpTo: 'admin@example.com',
    });
    expect(mail.type).toBe('email');
    expect(mail.targetPreview).toBe('admin@example.com via smtp.resend.com:587');
  });

  it('não resolve alerta ativo quando o coletor retorna falha transitória (null)', async () => {
    const { service, setCpu } = buildTestAlertsService({ cpuPercent: 95 });
    const rule = await service.createRule({
      name: 'CPU Teste',
      metric: 'cpu_percent',
      severity: 'critical',
      enabled: true,
      threshold: 90,
      durationSeconds: 0,
      cooldownMinutes: 15,
      notifyOnRecovery: true,
    });

    const first = await service.evaluateNow();
    expect(first.rules.find((r) => r.id === rule.id)?.active).toBe(true);

    // Simula falha transitória do coletor (null) -> alerta DEVE continuar ativo!
    setCpu(null);
    const duringOutage = await service.evaluateNow();
    expect(duringOutage.rules.find((r) => r.id === rule.id)?.active).toBe(true);

    // Recuperação real (35%) -> agora sim resolve!
    setCpu(35);
    const recovered = await service.evaluateNow();
    expect(recovered.rules.find((r) => r.id === rule.id)?.active).toBe(false);
  });

  it('suprime alertas durante janela de manutenção e expõe banner público na Status Page', async () => {
    const { service, invalidatePublicStatusCache } = buildTestAlertsService({ cpuPercent: 96 });
    const rule = await service.createRule({
      name: 'CPU Manutenção',
      metric: 'cpu_percent',
      severity: 'critical',
      enabled: true,
      threshold: 90,
      durationSeconds: 0,
      cooldownMinutes: 15,
      notifyOnRecovery: true,
    });

    const mw = await service.createMaintenanceWindow(
      {
        reason: 'Deploy agendado da API',
        durationMinutes: 60,
        ruleIds: [],
        showOnStatusPage: true,
      },
      'luis@example.com',
    );

    expect(invalidatePublicStatusCache).toHaveBeenCalled();
    expect(service.getActivePublicMaintenance()?.reason).toBe('Deploy agendado da API');

    const duringMaint = await service.evaluateNow();
    expect(duringMaint.rules.find((r) => r.id === rule.id)?.active).toBe(false);
    expect(duringMaint.activeMaintenance?.id).toBe(mw.id);

    await service.deleteMaintenanceWindow(mw.id);
    expect(service.getActivePublicMaintenance()).toBeNull();

    const afterMaint = await service.evaluateNow();
    expect(afterMaint.rules.find((r) => r.id === rule.id)?.active).toBe(true);
  });

  it('avalia novas métricas ssl_cert_expiring, docker_container_unhealthy e oom_kill_detected', async () => {
    const { service, setOomLines } = buildTestAlertsService({
      cpuPercent: 10,
      tlsDaysRemaining: 5,
      dockerUnhealthy: true,
      oomLines: ['Out of memory: Killed process 100 (java)'],
    });

    const sslRule = await service.createRule({
      name: 'TLS < 14d',
      metric: 'ssl_cert_expiring',
      severity: 'warning',
      enabled: true,
      threshold: 14,
      durationSeconds: 0,
      cooldownMinutes: 60,
      notifyOnRecovery: true,
    });
    const dockerRule = await service.createRule({
      name: 'Docker Unhealthy',
      metric: 'docker_container_unhealthy',
      severity: 'critical',
      enabled: true,
      threshold: 1,
      durationSeconds: 0,
      cooldownMinutes: 15,
      notifyOnRecovery: true,
    });
    const oomRule = await service.createRule({
      name: 'Kernel OOM',
      metric: 'oom_kill_detected',
      severity: 'critical',
      enabled: true,
      threshold: 1,
      durationSeconds: 0,
      cooldownMinutes: 15,
      notifyOnRecovery: false,
    });

    // 1ª avaliação: SSL e Docker disparam; OOM apenas cria baseline
    const res1 = await service.evaluateNow();
    expect(res1.rules.find((r) => r.id === sslRule.id)?.active).toBe(true);
    expect(res1.rules.find((r) => r.id === dockerRule.id)?.active).toBe(true);
    expect(res1.events.some((e) => e.ruleId === oomRule.id)).toBe(false);

    // 2ª avaliação com novo evento OOM no dmesg -> dispara!
    setOomLines([
      'Out of memory: Killed process 100 (java)',
      'kernel: Out of memory: Killed process 202 (node)',
    ]);
    const res2 = await service.evaluateNow();
    expect(res2.events.some((e) => e.ruleId === oomRule.id && e.state === 'firing')).toBe(true);
  });
});
