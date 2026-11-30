import crypto from 'node:crypto';
import os from 'node:os';
import type {
  AlertChannelTestResult,
  AlertChannelView,
  AlertEvent,
  AlertMetricType,
  AlertRule,
  AlertSeverity,
  AlertsOverviewResponse,
  CreateAlertChannelBody,
  CreateAlertRuleBody,
  UpdateAlertChannelBody,
  UpdateAlertRuleBody,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeHealthCheckUrl } from '../../domain/policies/url-policy.js';
import { AlertEventModel } from '../../infrastructure/database/models/alert-event.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import { maskSecretValue, maskWebhookUrl } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import type { NetworkSecurityService } from '../host/network-security.service.js';
import type { SystemdService } from '../host/systemd.service.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';
import type { MetricsCollector } from '../metrics/metrics.collector.js';
import type { CloudflareMonitorService } from './cloudflare.service.js';
import type { HealthCheckService } from './health-check.service.js';

interface StoredAlertChannel {
  id: string;
  name: string;
  type: 'discord' | 'telegram' | 'webhook';
  enabled: boolean;
  webhookUrl?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  webhookHeaderName?: string;
  webhookHeaderValue?: string;
  createdAt: string;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastError: string | null;
}

interface StoredAlertRule {
  id: string;
  name: string;
  metric: AlertMetricType;
  severity: AlertSeverity;
  enabled: boolean;
  threshold: number | null;
  durationSeconds: number;
  cooldownMinutes: number;
  targetFilter: string | null;
  notifyOnRecovery: boolean;
}

interface RuleRuntimeState {
  breachSinceMs: number | null;
  active: boolean;
  lastTriggeredAt: string | null;
  lastResolvedAt: string | null;
  lastNotifiedMs: number;
}

const VAULT_CHANNELS_KEY = 'alerts.channels.v1';
const VAULT_RULES_KEY = 'alerts.rules.v1';
const MAX_MEMORY_EVENTS = 150;

const DEFAULT_RULES: StoredAlertRule[] = [
  {
    id: 'rule-cpu-high',
    name: 'CPU Crítica (> 90%)',
    metric: 'cpu_percent',
    severity: 'critical',
    enabled: true,
    threshold: 90,
    durationSeconds: 120,
    cooldownMinutes: 15,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-ram-high',
    name: 'RAM Crítica (> 90%)',
    metric: 'memory_percent',
    severity: 'critical',
    enabled: true,
    threshold: 90,
    durationSeconds: 120,
    cooldownMinutes: 15,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-disk-high',
    name: 'Disco Cheio (> 85%)',
    metric: 'disk_percent',
    severity: 'warning',
    enabled: true,
    threshold: 85,
    durationSeconds: 60,
    cooldownMinutes: 60,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-healthcheck-down',
    name: 'Health-Check HTTP Offline',
    metric: 'health_check_down',
    severity: 'critical',
    enabled: true,
    threshold: 2,
    durationSeconds: 0,
    cooldownMinutes: 10,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-k8s-crash',
    name: 'Pod K8s em CrashLoop / OOMKilled',
    metric: 'k8s_pod_crash',
    severity: 'critical',
    enabled: true,
    threshold: 1,
    durationSeconds: 0,
    cooldownMinutes: 15,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-systemd-failed',
    name: 'Serviço Systemd em Falha',
    metric: 'systemd_unit_failed',
    severity: 'warning',
    enabled: true,
    threshold: 1,
    durationSeconds: 0,
    cooldownMinutes: 15,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-cloudflare-down',
    name: 'Cloudflare Tunnel Offline',
    metric: 'cloudflare_down',
    severity: 'critical',
    enabled: true,
    threshold: 1,
    durationSeconds: 60,
    cooldownMinutes: 10,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-ssh-login',
    name: 'Novo Login SSH na VM',
    metric: 'ssh_login',
    severity: 'info',
    enabled: false,
    threshold: 1,
    durationSeconds: 0,
    cooldownMinutes: 5,
    targetFilter: null,
    notifyOnRecovery: false,
  },
];

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export interface AlertsServiceDeps {
  mongo: MongoManager;
  vault: EncryptedSettingsService;
  metrics: MetricsCollector;
  healthChecks: HealthCheckService;
  cloudflare: CloudflareMonitorService;
  systemd: SystemdService;
  k8sWorkloads: K8sWorkloadService;
  networkSecurity: NetworkSecurityService;
}

export class AlertsService {
  private readonly runtimeState = new Map<string, RuleRuntimeState>();
  private readonly memoryEvents: AlertEvent[] = [];
  private readonly lastKnownSshSignatures = new Map<string, string>();
  private initialSshSignature: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private evaluating = false;
  private readonly hostname = os.hostname();

  constructor(
    private readonly deps: AlertsServiceDeps,
    private readonly intervalMs = 30_000,
  ) {}

  async start(): Promise<void> {
    await this.ensureDefaultRules();
    // Baseline inicial de SSH para evitar disparar alerta sobre logins antigos
    await this.captureInitialSshBaseline();
    this.timer = setInterval(() => {
      void this.evaluateNow().catch(() => undefined);
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async ensureDefaultRules(): Promise<void> {
    const existing = await this.deps.vault.getSecret<StoredAlertRule[] | null>(VAULT_RULES_KEY, null);
    if (!existing) {
      await this.deps.vault.setSecret(VAULT_RULES_KEY, DEFAULT_RULES);
    }
  }

  private async captureInitialSshBaseline(): Promise<void> {
    try {
      const net = await this.deps.networkSecurity.getOverview();
      const firstSsh = net.recentLogins.find((l) => l.tty.startsWith('pts/'));
      if (firstSsh) {
        this.initialSshSignature = `${firstSsh.user}|${firstSsh.tty}|${firstSsh.host}|${firstSsh.startedAt}`;
      }
    } catch {
      // noop
    }
  }

  private async loadChannels(): Promise<StoredAlertChannel[]> {
    return this.deps.vault.getSecret<StoredAlertChannel[]>(VAULT_CHANNELS_KEY, []);
  }

  private async saveChannels(channels: StoredAlertChannel[]): Promise<void> {
    await this.deps.vault.setSecret(VAULT_CHANNELS_KEY, channels);
  }

  private async loadRules(): Promise<StoredAlertRule[]> {
    const rules = await this.deps.vault.getSecret<StoredAlertRule[] | null>(VAULT_RULES_KEY, null);
    if (!rules) {
      await this.deps.vault.setSecret(VAULT_RULES_KEY, DEFAULT_RULES);
      return [...DEFAULT_RULES];
    }
    return rules;
  }

  private async saveRules(rules: StoredAlertRule[]): Promise<void> {
    await this.deps.vault.setSecret(VAULT_RULES_KEY, rules);
  }

  private toChannelView(ch: StoredAlertChannel): AlertChannelView {
    let targetPreview = '—';
    if (ch.type === 'telegram') {
      targetPreview = `Bot ${maskSecretValue(ch.telegramBotToken ?? '', 6, 4)} · chat ${ch.telegramChatId ?? '?'}`;
    } else if (ch.webhookUrl) {
      targetPreview = maskWebhookUrl(ch.webhookUrl);
    }
    return {
      id: ch.id,
      name: ch.name,
      type: ch.type,
      enabled: ch.enabled,
      targetPreview,
      createdAt: ch.createdAt,
      lastTestedAt: ch.lastTestedAt,
      lastTestOk: ch.lastTestOk,
      lastError: ch.lastError,
    };
  }

  private toRuleView(rule: StoredAlertRule): AlertRule {
    const rt = this.runtimeState.get(rule.id);
    return {
      ...rule,
      active: rt?.active ?? false,
      lastTriggeredAt: rt?.lastTriggeredAt ?? null,
      lastResolvedAt: rt?.lastResolvedAt ?? null,
    };
  }

  async getOverview(): Promise<AlertsOverviewResponse> {
    const [channels, rules, events] = await Promise.all([
      this.loadChannels(),
      this.loadRules(),
      this.listRecentEvents(60),
    ]);

    const ruleViews = rules.map((r) => this.toRuleView(r));
    return {
      source: this.deps.vault.getSource(),
      channels: channels.map((c) => this.toChannelView(c)),
      rules: ruleViews,
      events,
      activeFiringCount: ruleViews.filter((r) => r.active).length,
    };
  }

  async createChannel(body: CreateAlertChannelBody): Promise<AlertChannelView> {
    this.validateChannelPayload(body.type, body);
    const channels = await this.loadChannels();
    if (channels.length >= 20) {
      throw new ValidationError('Limite máximo de 20 canais de notificação atingido.');
    }

    const created: StoredAlertChannel = {
      id: crypto.randomUUID(),
      name: body.name,
      type: body.type,
      enabled: body.enabled,
      webhookUrl: body.webhookUrl,
      telegramBotToken: body.telegramBotToken,
      telegramChatId: body.telegramChatId,
      webhookHeaderName: body.webhookHeaderName?.trim() || undefined,
      webhookHeaderValue: body.webhookHeaderValue?.trim() || undefined,
      createdAt: new Date().toISOString(),
      lastTestedAt: null,
      lastTestOk: null,
      lastError: null,
    };

    channels.push(created);
    await this.saveChannels(channels);
    return this.toChannelView(created);
  }

  async updateChannel(id: string, body: UpdateAlertChannelBody): Promise<AlertChannelView> {
    const channels = await this.loadChannels();
    const idx = channels.findIndex((c) => c.id === id);
    if (idx === -1) throw new NotFoundError('Canal de notificação não encontrado.');

    const current = channels[idx]!;
    const merged: StoredAlertChannel = {
      ...current,
      name: body.name ?? current.name,
      enabled: body.enabled ?? current.enabled,
      webhookUrl: body.webhookUrl ?? current.webhookUrl,
      telegramBotToken: body.telegramBotToken ?? current.telegramBotToken,
      telegramChatId: body.telegramChatId ?? current.telegramChatId,
      webhookHeaderName:
        body.webhookHeaderName !== undefined
          ? body.webhookHeaderName.trim() || undefined
          : current.webhookHeaderName,
      webhookHeaderValue:
        body.webhookHeaderValue !== undefined
          ? body.webhookHeaderValue.trim() || undefined
          : current.webhookHeaderValue,
    };
    this.validateChannelPayload(merged.type, merged);
    channels[idx] = merged;
    await this.saveChannels(channels);
    return this.toChannelView(merged);
  }

  async deleteChannel(id: string): Promise<void> {
    const channels = await this.loadChannels();
    const next = channels.filter((c) => c.id !== id);
    if (next.length === channels.length) {
      throw new NotFoundError('Canal de notificação não encontrado.');
    }
    await this.saveChannels(next);
  }

  async testChannel(id: string): Promise<AlertChannelTestResult> {
    const initialChannels = await this.loadChannels();
    const initialChannel = initialChannels.find((c) => c.id === id);
    if (!initialChannel) throw new NotFoundError('Canal de notificação não encontrado.');
    const testedAt = new Date().toISOString();

    try {
      await this.dispatchToChannel(initialChannel, {
        ruleName: 'Teste de Conectividade',
        metric: 'cpu_percent',
        severity: 'info',
        state: 'resolved',
        message: `Notificação de teste enviada pelo VM Control v2 (${this.hostname}). Canal configurado com sucesso!`,
        value: null,
        ts: testedAt,
      });
      // Recarrega lista imediatamente antes de salvar para evitar lost-update em edições concorrentes
      const freshChannels = await this.loadChannels();
      const freshIdx = freshChannels.findIndex((c) => c.id === id);
      if (freshIdx !== -1) {
        freshChannels[freshIdx] = {
          ...freshChannels[freshIdx]!,
          lastTestedAt: testedAt,
          lastTestOk: true,
          lastError: null,
        };
        await this.saveChannels(freshChannels);
      }
      return { ok: true, message: 'Notificação de teste entregue com sucesso.', testedAt };
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Falha ao enviar notificação de teste.';
      if (initialChannel.telegramBotToken) {
        msg = msg.split(initialChannel.telegramBotToken).join('***');
      }
      const freshChannels = await this.loadChannels();
      const freshIdx = freshChannels.findIndex((c) => c.id === id);
      if (freshIdx !== -1) {
        freshChannels[freshIdx] = {
          ...freshChannels[freshIdx]!,
          lastTestedAt: testedAt,
          lastTestOk: false,
          lastError: msg,
        };
        await this.saveChannels(freshChannels);
      }
      return { ok: false, message: msg, testedAt };
    }
  }

  async createRule(body: CreateAlertRuleBody): Promise<AlertRule> {
    const rules = await this.loadRules();
    if (rules.length >= 50) {
      throw new ValidationError('Limite máximo de 50 regras de alerta atingido.');
    }
    const created: StoredAlertRule = {
      id: crypto.randomUUID(),
      name: body.name,
      metric: body.metric,
      severity: body.severity,
      enabled: body.enabled,
      threshold: body.threshold,
      durationSeconds: body.durationSeconds,
      cooldownMinutes: body.cooldownMinutes,
      targetFilter: body.targetFilter?.trim() || null,
      notifyOnRecovery: body.notifyOnRecovery,
    };
    rules.push(created);
    await this.saveRules(rules);
    return this.toRuleView(created);
  }

  async updateRule(id: string, body: UpdateAlertRuleBody): Promise<AlertRule> {
    const rules = await this.loadRules();
    const idx = rules.findIndex((r) => r.id === id);
    if (idx === -1) throw new NotFoundError('Regra de alerta não encontrada.');
    const current = rules[idx]!;
    const updated: StoredAlertRule = {
      ...current,
      name: body.name ?? current.name,
      severity: body.severity ?? current.severity,
      enabled: body.enabled ?? current.enabled,
      threshold: body.threshold !== undefined ? body.threshold : current.threshold,
      durationSeconds: body.durationSeconds ?? current.durationSeconds,
      cooldownMinutes: body.cooldownMinutes ?? current.cooldownMinutes,
      targetFilter:
        body.targetFilter !== undefined
          ? body.targetFilter?.trim() || null
          : current.targetFilter,
      notifyOnRecovery: body.notifyOnRecovery ?? current.notifyOnRecovery,
    };
    rules[idx] = updated;
    await this.saveRules(rules);
    if (!updated.enabled) {
      this.runtimeState.delete(updated.id);
    }
    return this.toRuleView(updated);
  }

  async deleteRule(id: string): Promise<void> {
    const rules = await this.loadRules();
    const next = rules.filter((r) => r.id !== id);
    if (next.length === rules.length) {
      throw new NotFoundError('Regra de alerta não encontrada.');
    }
    this.runtimeState.delete(id);
    await this.saveRules(next);
  }

  private validateChannelPayload(
    type: 'discord' | 'telegram' | 'webhook',
    payload: {
      webhookUrl?: string;
      telegramBotToken?: string;
      telegramChatId?: string;
    },
  ): void {
    if (type === 'discord' || type === 'webhook') {
      if (!payload.webhookUrl) {
        throw new ValidationError('URL do webhook é obrigatória para este canal.');
      }
      const parsed = assertSafeHealthCheckUrl(payload.webhookUrl);
      const host = parsed.hostname.toLowerCase();
      const isDiscordHost =
        host === 'discord.com' ||
        host.endsWith('.discord.com') ||
        host === 'discordapp.com' ||
        host.endsWith('.discordapp.com');
      if (type === 'discord' && !isDiscordHost) {
        throw new ValidationError('URL do Discord deve apontar para discord.com ou discordapp.com.');
      }
    } else if (type === 'telegram') {
      if (!payload.telegramBotToken || !payload.telegramChatId) {
        throw new ValidationError('Bot Token e Chat ID são obrigatórios para o Telegram.');
      }
      if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(payload.telegramBotToken)) {
        throw new ValidationError('Formato de Telegram Bot Token inválido.');
      }
      if (!/^-?\d+$/.test(payload.telegramChatId) && !/^@[A-Za-z0-9_]{5,}$/.test(payload.telegramChatId)) {
        throw new ValidationError('Chat ID do Telegram inválido (use ID numérico ou @canal).');
      }
    }
  }

  async evaluateNow(): Promise<AlertsOverviewResponse> {
    if (this.evaluating) {
      return this.getOverview();
    }
    this.evaluating = true;
    try {
      const [rules, channels] = await Promise.all([this.loadRules(), this.loadChannels()]);
      const enabledRules = rules.filter((r) => r.enabled);
      if (enabledRules.length === 0) {
        return this.getOverview();
      }

      const activeChannels = channels.filter((c) => c.enabled);
      const neededMetrics = new Set(enabledRules.map((r) => r.metric));

      // Coleta apenas os domínios necessários pelas regras habilitadas
      const snapshot =
        neededMetrics.has('cpu_percent') ||
        neededMetrics.has('memory_percent') ||
        neededMetrics.has('disk_percent') ||
        neededMetrics.has('swap_percent')
          ? await this.deps.metrics.getLatest().catch(() => null)
          : null;

      const healthChecks = neededMetrics.has('health_check_down')
        ? await this.deps.healthChecks.listWithStatus().catch(() => null)
        : null;

      const k8sPods = neededMetrics.has('k8s_pod_crash')
        ? await this.deps.k8sWorkloads.listPods('all').catch(() => null)
        : null;

      const systemdUnits = neededMetrics.has('systemd_unit_failed')
        ? await this.deps.systemd.listUnits().catch(() => null)
        : null;

      const cloudflare = neededMetrics.has('cloudflare_down')
        ? await this.deps.cloudflare.getStatus().catch(() => null)
        : null;

      const network = neededMetrics.has('ssh_login')
        ? await this.deps.networkSecurity.getOverview().catch(() => null)
        : null;

      const nowMs = Date.now();

      for (const rule of enabledRules) {
        const evalRes = this.evaluateRule(rule, {
          snapshot,
          healthChecks,
          k8sPods,
          systemdUnits,
          cloudflare,
          network,
        });
        await this.processEvaluation(rule, evalRes, activeChannels, nowMs);
      }
    } finally {
      this.evaluating = false;
    }
    return this.getOverview();
  }

  private evaluateRule(
    rule: StoredAlertRule,
    ctx: {
      snapshot: Awaited<ReturnType<MetricsCollector['getLatest']>> | null;
      healthChecks: Awaited<ReturnType<HealthCheckService['listWithStatus']>> | null;
      k8sPods: Awaited<ReturnType<K8sWorkloadService['listPods']>> | null;
      systemdUnits: Awaited<ReturnType<SystemdService['listUnits']>> | null;
      cloudflare: Awaited<ReturnType<CloudflareMonitorService['getStatus']>> | null;
      network: Awaited<ReturnType<NetworkSecurityService['getOverview']>> | null;
    },
  ): { breached: boolean; value: number | null; message: string } {
    const threshold = rule.threshold ?? 1;
    const filter = rule.targetFilter?.toLowerCase() ?? null;

    switch (rule.metric) {
      case 'cpu_percent': {
        if (!ctx.snapshot) return { breached: false, value: null, message: '' };
        const v = ctx.snapshot.cpu.totalPercent;
        return {
          breached: v >= threshold,
          value: v,
          message: `CPU em ${v.toFixed(1)}% (limiar ${threshold}%) no host ${this.hostname}.`,
        };
      }
      case 'memory_percent': {
        if (!ctx.snapshot) return { breached: false, value: null, message: '' };
        const v = ctx.snapshot.memory.usedPercent;
        return {
          breached: v >= threshold,
          value: v,
          message: `Memória RAM em ${v.toFixed(1)}% (limiar ${threshold}%) no host ${this.hostname}.`,
        };
      }
      case 'disk_percent': {
        if (!ctx.snapshot || ctx.snapshot.disk.totalBytes === 0) {
          return { breached: false, value: null, message: '' };
        }
        const v = ctx.snapshot.disk.usedPercent;
        return {
          breached: v >= threshold,
          value: v,
          message: `Disco / em ${v.toFixed(1)}% de uso (limiar ${threshold}%) no host ${this.hostname}.`,
        };
      }
      case 'swap_percent': {
        if (!ctx.snapshot || ctx.snapshot.memory.swapTotalBytes === 0) {
          return { breached: false, value: null, message: '' };
        }
        const v = Number(
          ((ctx.snapshot.memory.swapUsedBytes / ctx.snapshot.memory.swapTotalBytes) * 100).toFixed(1),
        );
        return {
          breached: v >= threshold,
          value: v,
          message: `Swap em ${v.toFixed(1)}% (limiar ${threshold}%) no host ${this.hostname}.`,
        };
      }
      case 'health_check_down': {
        if (!ctx.healthChecks) return { breached: false, value: null, message: '' };
        const failing: string[] = [];
        const minFailures = Math.max(1, Math.round(threshold));
        for (const t of ctx.healthChecks.targets) {
          if (!t.enabled) continue;
          if (filter && !t.name.toLowerCase().includes(filter) && !t.url.toLowerCase().includes(filter)) {
            continue;
          }
          const recent = t.history.slice(-minFailures);
          if (recent.length >= minFailures && recent.every((s) => !s.ok)) {
            failing.push(`${t.name} (${t.latest?.error ?? 'falha'})`);
          }
        }
        return {
          breached: failing.length > 0,
          value: failing.length,
          message: `Health-check(s) fora do ar: ${failing.join(', ')}.`,
        };
      }
      case 'k8s_pod_crash': {
        if (!ctx.k8sPods) return { breached: false, value: null, message: '' };
        const badPods = ctx.k8sPods.filter((p) => {
          if (filter && !p.namespace.toLowerCase().includes(filter) && !p.name.toLowerCase().includes(filter)) {
            return false;
          }
          if (p.phase === 'Failed') return true;
          return p.containers.some(
            (c) =>
              c.reason === 'CrashLoopBackOff' ||
              c.reason === 'OOMKilled' ||
              c.reason === 'ImagePullBackOff' ||
              c.reason === 'ErrImagePull',
          );
        });
        return {
          breached: badPods.length >= Math.max(1, Math.round(threshold)),
          value: badPods.length,
          message: `Pod(s) K8s com falha crítica: ${badPods
            .slice(0, 5)
            .map((p) => `${p.namespace}/${p.name}`)
            .join(', ')}.`,
        };
      }
      case 'systemd_unit_failed': {
        if (!ctx.systemdUnits) return { breached: false, value: null, message: '' };
        const failed = ctx.systemdUnits.filter((u) => {
          if (u.activeState !== 'failed') return false;
          if (filter && !u.name.toLowerCase().includes(filter)) return false;
          return true;
        });
        return {
          breached: failed.length >= Math.max(1, Math.round(threshold)),
          value: failed.length,
          message: `Serviço(s) systemd em falha: ${failed
            .slice(0, 6)
            .map((u) => u.name)
            .join(', ')}.`,
        };
      }
      case 'cloudflare_down': {
        if (!ctx.cloudflare || ctx.cloudflare.mode === 'unavailable') {
          return { breached: false, value: null, message: '' };
        }
        return {
          breached: !ctx.cloudflare.healthy,
          value: ctx.cloudflare.activeConnections,
          message: `Cloudflare Tunnel (${ctx.cloudflare.mode}) desconectado ou sem conexões ativas.`,
        };
      }
      case 'ssh_login': {
        if (!ctx.network) return { breached: false, value: null, message: '' };
        const firstSsh = ctx.network.recentLogins.find((l) => {
          if (!l.tty.startsWith('pts/')) return false;
          if (filter) {
            return (
              l.user.toLowerCase().includes(filter) ||
              l.host.toLowerCase().includes(filter) ||
              l.tty.toLowerCase().includes(filter)
            );
          }
          return true;
        });
        if (!firstSsh) return { breached: false, value: 0, message: '' };
        const sig = `${firstSsh.user}|${firstSsh.tty}|${firstSsh.host}|${firstSsh.startedAt}`;
        const prevSig = this.lastKnownSshSignatures.get(rule.id) ?? this.initialSshSignature;
        if (prevSig === null) {
          this.lastKnownSshSignatures.set(rule.id, sig);
          return { breached: false, value: 0, message: '' };
        }
        if (sig !== prevSig) {
          this.lastKnownSshSignatures.set(rule.id, sig);
          return {
            breached: true,
            value: 1,
            message: `Novo login SSH detectado: ${firstSsh.user}@${this.hostname} via ${firstSsh.host} (${firstSsh.tty}).`,
          };
        }
        return { breached: false, value: 0, message: '' };
      }
    }
  }

  private async processEvaluation(
    rule: StoredAlertRule,
    res: { breached: boolean; value: number | null; message: string },
    channels: StoredAlertChannel[],
    nowMs: number,
  ): Promise<void> {
    const state = this.runtimeState.get(rule.id) ?? {
      breachSinceMs: null,
      active: false,
      lastTriggeredAt: null,
      lastResolvedAt: null,
      lastNotifiedMs: 0,
    };

    const nowIso = new Date(nowMs).toISOString();

    if (res.breached) {
      if (state.breachSinceMs === null) {
        state.breachSinceMs = nowMs;
      }
      const elapsedSec = (nowMs - state.breachSinceMs) / 1000;
      const cooldownMs = rule.cooldownMinutes * 60 * 1000;
      const cooldownElapsed = state.lastNotifiedMs === 0 || nowMs - state.lastNotifiedMs >= cooldownMs;
      const shouldFire =
        elapsedSec >= rule.durationSeconds &&
        (rule.metric === 'ssh_login' ? cooldownElapsed : !state.active || cooldownElapsed);

      if (shouldFire) {
        state.active = rule.metric !== 'ssh_login';
        state.lastTriggeredAt = nowIso;
        state.lastNotifiedMs = nowMs;
        if (rule.metric === 'ssh_login') {
          state.breachSinceMs = null;
        }
        const notified = await this.broadcast(channels, {
          ruleName: rule.name,
          metric: rule.metric,
          severity: rule.severity,
          state: 'firing',
          message: res.message,
          value: res.value,
          ts: nowIso,
        });
        await this.recordEvent({
          id: crypto.randomUUID(),
          ruleId: rule.id,
          ruleName: rule.name,
          metric: rule.metric,
          severity: rule.severity,
          state: 'firing',
          message: res.message,
          value: res.value,
          notifiedChannels: notified,
          ts: nowIso,
        });
      }
    } else {
      state.breachSinceMs = null;
      if (state.active) {
        state.active = false;
        state.lastResolvedAt = nowIso;
        const msg = `Recuperado: ${rule.name} voltou ao estado normal em ${this.hostname}.`;
        const notified = rule.notifyOnRecovery
          ? await this.broadcast(channels, {
              ruleName: rule.name,
              metric: rule.metric,
              severity: rule.severity,
              state: 'resolved',
              message: msg,
              value: res.value,
              ts: nowIso,
            })
          : [];
        await this.recordEvent({
          id: crypto.randomUUID(),
          ruleId: rule.id,
          ruleName: rule.name,
          metric: rule.metric,
          severity: rule.severity,
          state: 'resolved',
          message: msg,
          value: res.value,
          notifiedChannels: notified,
          ts: nowIso,
        });
      }
    }

    this.runtimeState.set(rule.id, state);
  }

  private async broadcast(
    channels: StoredAlertChannel[],
    payload: {
      ruleName: string;
      metric: AlertMetricType;
      severity: AlertSeverity;
      state: 'firing' | 'resolved';
      message: string;
      value: number | null;
      ts: string;
    },
  ): Promise<string[]> {
    const delivered: string[] = [];
    await Promise.all(
      channels.map(async (ch) => {
        try {
          await this.dispatchToChannel(ch, payload);
          delivered.push(ch.name);
        } catch {
          // Não interrompe outros canais nem a avaliação
        }
      }),
    );
    return delivered;
  }

  private async dispatchToChannel(
    ch: StoredAlertChannel,
    payload: {
      ruleName: string;
      metric: AlertMetricType;
      severity: AlertSeverity;
      state: 'firing' | 'resolved';
      message: string;
      value: number | null;
      ts: string;
    },
  ): Promise<void> {
    if (ch.type === 'discord') {
      if (!ch.webhookUrl) throw new Error('Webhook Discord ausente.');
      assertSafeHealthCheckUrl(ch.webhookUrl);
      const color =
        payload.state === 'resolved'
          ? 0x10b981
          : payload.severity === 'critical'
            ? 0xf43f5e
            : payload.severity === 'warning'
              ? 0xf59e0b
              : 0x38bdf8;
      const emoji =
        payload.state === 'resolved'
          ? '✅'
          : payload.severity === 'critical'
            ? '🚨'
            : payload.severity === 'warning'
              ? '⚠️'
              : 'ℹ️';
      const res = await fetch(ch.webhookUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          username: 'VM Control v2',
          embeds: [
            {
              title: `${emoji} [${payload.state === 'resolved' ? 'RECUPERADO' : payload.severity.toUpperCase()}] ${payload.ruleName}`,
              description: payload.message,
              color,
              fields: [
                { name: 'Host', value: this.hostname, inline: true },
                { name: 'Métrica', value: payload.metric, inline: true },
                ...(payload.value !== null
                  ? [{ name: 'Valor', value: String(payload.value), inline: true }]
                  : []),
              ],
              timestamp: payload.ts,
            },
          ],
        }),
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`Discord retornou redirecionamento HTTP ${res.status} (bloqueado por segurança).`);
      }
      if (!res.ok) throw new Error(`Discord retornou HTTP ${res.status}`);
      return;
    }

    if (ch.type === 'telegram') {
      if (!ch.telegramBotToken || !ch.telegramChatId) {
        throw new Error('Credenciais do Telegram incompletas.');
      }
      const prefix =
        payload.state === 'resolved'
          ? '✅ RECUPERADO'
          : payload.severity === 'critical'
            ? '🚨 CRÍTICO'
            : payload.severity === 'warning'
              ? '⚠️ ALERTA'
              : 'ℹ️ INFO';
      const text = [
        `<b>${prefix} — ${escapeHtml(payload.ruleName)}</b>`,
        escapeHtml(payload.message),
        `<i>Host:</i> <code>${escapeHtml(this.hostname)}</code> · <i>Métrica:</i> <code>${escapeHtml(payload.metric)}</code>`,
      ].join('\n');

      const res = await fetch(`https://api.telegram.org/bot${ch.telegramBotToken}/sendMessage`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          chat_id: ch.telegramChatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      });
      const raw = await res.text().catch(() => '');
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`Telegram retornou redirecionamento HTTP ${res.status} (bloqueado).`);
      }
      if (!res.ok) {
        const sanitized = raw.split(ch.telegramBotToken).join('***').slice(0, 120);
        throw new Error(`Telegram retornou HTTP ${res.status}: ${sanitized}`);
      }
      return;
    }

    // Generic HTTP Webhook
    if (!ch.webhookUrl) throw new Error('URL de webhook ausente.');
    assertSafeHealthCheckUrl(ch.webhookUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'VMControl-Alerts/2.0',
    };
    if (ch.webhookHeaderName && ch.webhookHeaderValue) {
      headers[ch.webhookHeaderName] = ch.webhookHeaderValue;
    }
    const res = await fetch(ch.webhookUrl, {
      method: 'POST',
      redirect: 'manual',
      headers,
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        source: 'vm-control-v2',
        host: this.hostname,
        ...payload,
      }),
    });
    await res.body?.cancel().catch(() => undefined);
    if (res.status >= 300 && res.status < 400) {
      throw new Error(`Webhook retornou redirecionamento HTTP ${res.status} (bloqueado por segurança).`);
    }
    if (!res.ok) throw new Error(`Webhook retornou HTTP ${res.status}`);
  }

  private async recordEvent(event: AlertEvent): Promise<void> {
    this.memoryEvents.unshift(event);
    if (this.memoryEvents.length > MAX_MEMORY_EVENTS) {
      this.memoryEvents.pop();
    }
    if (this.deps.mongo.isConnected()) {
      try {
        await AlertEventModel.create({
          ruleId: event.ruleId,
          ruleName: event.ruleName,
          metric: event.metric,
          severity: event.severity,
          state: event.state,
          message: event.message,
          value: event.value,
          notifiedChannels: event.notifiedChannels,
          ts: new Date(event.ts),
        });
      } catch {
        // Fallback já gravado em memória
      }
    }
  }

  private async listRecentEvents(limit = 60): Promise<AlertEvent[]> {
    if (this.deps.mongo.isConnected()) {
      try {
        const docs = await AlertEventModel.find().sort({ ts: -1 }).limit(limit).lean();
        return docs.map((d) => ({
          id: String(d._id),
          ruleId: d.ruleId,
          ruleName: d.ruleName,
          metric: d.metric,
          severity: d.severity,
          state: d.state,
          message: d.message,
          value: d.value ?? null,
          notifiedChannels: d.notifiedChannels ?? [],
          ts: d.ts.toISOString(),
        }));
      } catch {
        // Fallback para memória
      }
    }
    return this.memoryEvents.slice(0, limit);
  }
}
