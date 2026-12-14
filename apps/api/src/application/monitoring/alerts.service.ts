import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import type {
  AlertChannelTestResult,
  AlertChannelType,
  AlertChannelView,
  AlertEvent,
  AlertMaintenanceWindow,
  AlertMetricType,
  AlertRemediationConfig,
  AlertRemediationResult,
  AlertRule,
  AlertSeverity,
  AlertsOverviewResponse,
  CreateAlertChannelBody,
  CreateAlertMaintenanceBody,
  CreateAlertRuleBody,
  K8sWorkloadKind,
  UpdateAlertChannelBody,
  UpdateAlertRuleBody,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertValidDockerId } from '../../domain/policies/docker-validators.js';
import { assertSafeSystemdUnit } from '../../domain/policies/host-validators.js';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import {
  assertSafeHealthCheckUrl,
  assertSafeResolvedUrl,
} from '../../domain/policies/url-policy.js';
import { AlertEventModel } from '../../infrastructure/database/models/alert-event.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import { assertValidSmtpHost, sendSmtpEmail } from '../../infrastructure/notifications/smtp.client.js';
import { maskSecretValue, maskWebhookUrl } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DockerService } from '../docker/docker.service.js';
import type { HostSystemService } from '../host/host-system.service.js';
import type { NetworkSecurityService } from '../host/network-security.service.js';
import type { SystemdService } from '../host/systemd.service.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';
import type { MetricsCollector } from '../metrics/metrics.collector.js';
import type { CloudflareMonitorService } from './cloudflare.service.js';
import type { DiskService } from './disk.service.js';
import type { HealthCheckService } from './health-check.service.js';
import type { OciCostService } from './oci-cost.service.js';

interface StoredAlertChannel {
  id: string;
  name: string;
  type: AlertChannelType;
  enabled: boolean;
  webhookUrl?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  webhookHeaderName?: string;
  webhookHeaderValue?: string;
  ntfyServerUrl?: string;
  ntfyTopic?: string;
  ntfyToken?: string;
  ntfyPriority?: number;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  smtpPass?: string;
  smtpFrom?: string;
  smtpTo?: string;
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
  remediation?: AlertRemediationConfig;
}

interface RuleRuntimeState {
  breachSinceMs: number | null;
  active: boolean;
  lastTriggeredAt: string | null;
  lastResolvedAt: string | null;
  lastNotifiedMs: number;
  lastRemediationMs: number;
  remediationDayKey: string;
  remediationsToday: number;
  lastRemediation: AlertRemediationResult | null;
}

const PROTECTED_REMEDIATION_UNITS = new Set([
  'ssh.service',
  'sshd.service',
  'networking.service',
  'systemd-networkd.service',
  'vmcontrol.service',
  'ufw.service',
  'iptables.service',
]);

const DEFAULT_REMEDIATION: AlertRemediationConfig = {
  enabled: false,
  action: 'none',
  target: null,
  cooldownMinutes: 30,
  maxExecutionsPerDay: 3,
};

const VAULT_CHANNELS_KEY = 'alerts.channels.v1';
const VAULT_RULES_KEY = 'alerts.rules.v1';
const VAULT_MAINTENANCE_KEY = 'alerts.maintenance.v1';
const MAX_MEMORY_EVENTS = 150;
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/;
const NTFY_TOPIC_RE = /^[A-Za-z0-9._-]{1,120}$/;
const FORBIDDEN_WEBHOOK_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'content-type',
  'upgrade',
  'te',
  'trailer',
  'keep-alive',
  'proxy-connection',
  'cookie',
]);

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
  {
    id: 'rule-oci-cost-guard',
    name: 'Oracle Cloud: Cobrança Fora do Always Free (> 0.01)',
    metric: 'oci_cost_threshold',
    severity: 'warning',
    enabled: false,
    threshold: 0.01,
    durationSeconds: 0,
    cooldownMinutes: 360,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-ssl-expiring',
    name: 'Certificado TLS Expirando (< 14 dias)',
    metric: 'ssl_cert_expiring',
    severity: 'warning',
    enabled: true,
    threshold: 14,
    durationSeconds: 0,
    cooldownMinutes: 720,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-docker-unhealthy',
    name: 'Container Docker Unhealthy / Falha',
    metric: 'docker_container_unhealthy',
    severity: 'critical',
    enabled: false,
    threshold: 1,
    durationSeconds: 60,
    cooldownMinutes: 15,
    targetFilter: null,
    notifyOnRecovery: true,
  },
  {
    id: 'rule-oom-kill',
    name: 'OOM Killer do Kernel Detectado',
    metric: 'oom_kill_detected',
    severity: 'critical',
    enabled: false,
    threshold: 1,
    durationSeconds: 0,
    cooldownMinutes: 30,
    targetFilter: null,
    notifyOnRecovery: false,
  },
  {
    id: 'rule-reboot-required',
    name: 'Reinicialização Pendente no Host',
    metric: 'reboot_required',
    severity: 'info',
    enabled: false,
    threshold: 1,
    durationSeconds: 0,
    cooldownMinutes: 1440,
    targetFilter: null,
    notifyOnRecovery: true,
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
  hostSystem?: HostSystemService;
  disk?: DiskService;
  docker?: DockerService;
  oci?: OciCostService;
  audit?: AuditService;
}

export class AlertsService {
  private readonly runtimeState = new Map<string, RuleRuntimeState>();
  private readonly memoryEvents: AlertEvent[] = [];
  private readonly lastKnownSshSignatures = new Map<string, string>();
  private readonly lastOomCounts = new Map<string, number>();
  private maintenanceCache: AlertMaintenanceWindow[] = [];
  private timer: NodeJS.Timeout | null = null;
  private evaluating = false;
  private readonly hostname = os.hostname();

  constructor(
    private readonly deps: AlertsServiceDeps,
    private readonly intervalMs = 30_000,
  ) {}

  async start(): Promise<void> {
    if (this.timer) return;
    await this.ensureDefaultRules();
    await this.loadMaintenanceWindows().catch(() => []);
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

  private async loadMaintenanceWindows(): Promise<AlertMaintenanceWindow[]> {
    const stored = await this.deps.vault.getSecret<AlertMaintenanceWindow[]>(
      VAULT_MAINTENANCE_KEY,
      [],
    );
    const nowMs = Date.now();
    const activeOrFuture = Array.isArray(stored)
      ? stored.filter((w) => Number.isFinite(Date.parse(w.endsAt)) && Date.parse(w.endsAt) > nowMs)
      : [];
    this.maintenanceCache = activeOrFuture;
    if (Array.isArray(stored) && activeOrFuture.length !== stored.length) {
      await this.deps.vault.setSecret(VAULT_MAINTENANCE_KEY, activeOrFuture).catch(() => undefined);
    }
    return activeOrFuture;
  }

  private async saveMaintenanceWindows(windows: AlertMaintenanceWindow[]): Promise<void> {
    this.maintenanceCache = windows;
    await this.deps.vault.setSecret(VAULT_MAINTENANCE_KEY, windows);
    this.deps.healthChecks.invalidatePublicStatusCache();
  }

  getActivePublicMaintenance(nowMs = Date.now()): { reason: string; endsAt: string } | null {
    const active = this.maintenanceCache.find(
      (w) =>
        w.showOnStatusPage &&
        Date.parse(w.startsAt) <= nowMs &&
        Date.parse(w.endsAt) > nowMs,
    );
    return active ? { reason: active.reason, endsAt: active.endsAt } : null;
  }

  private isRuleSuppressedByMaintenance(ruleId: string, nowMs: number): boolean {
    return this.maintenanceCache.some(
      (w) =>
        Date.parse(w.startsAt) <= nowMs &&
        Date.parse(w.endsAt) > nowMs &&
        (w.ruleIds.length === 0 || w.ruleIds.includes(ruleId)),
    );
  }

  async createMaintenanceWindow(
    body: CreateAlertMaintenanceBody,
    actorEmail: string,
  ): Promise<AlertMaintenanceWindow> {
    const nowMs = Date.now();
    let endsMs: number;
    if (body.endsAt) {
      endsMs = Date.parse(body.endsAt);
      if (!Number.isFinite(endsMs) || endsMs <= nowMs + 60_000) {
        throw new ValidationError('A data de término da manutenção deve estar no futuro (mínimo 1 minuto).');
      }
      if (endsMs > nowMs + 7 * 24 * 60 * 60 * 1000) {
        throw new ValidationError('A janela de manutenção pode durar no máximo 7 dias.');
      }
    } else {
      const mins = body.durationMinutes ?? 60;
      endsMs = nowMs + mins * 60_000;
    }

    const current = await this.loadMaintenanceWindows();
    if (current.length >= 20) {
      throw new ValidationError('Limite máximo de 20 janelas de manutenção simultâneas atingido.');
    }

    const created: AlertMaintenanceWindow = {
      id: crypto.randomUUID(),
      reason: body.reason.trim(),
      startsAt: new Date(nowMs).toISOString(),
      endsAt: new Date(endsMs).toISOString(),
      ruleIds: Array.from(new Set(body.ruleIds)),
      showOnStatusPage: Boolean(body.showOnStatusPage),
      createdBy: actorEmail,
      createdAt: new Date(nowMs).toISOString(),
    };

    current.push(created);
    await this.saveMaintenanceWindows(current);
    return created;
  }

  async deleteMaintenanceWindow(id: string): Promise<void> {
    const current = await this.loadMaintenanceWindows();
    const next = current.filter((w) => w.id !== id);
    if (next.length === current.length) {
      throw new NotFoundError('Janela de manutenção não encontrada.');
    }
    await this.saveMaintenanceWindows(next);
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
    } else if (ch.type === 'ntfy') {
      const base = (ch.ntfyServerUrl ?? 'https://ntfy.sh').replace(/\/+$/, '');
      targetPreview = `${base}/${ch.ntfyTopic ?? '?'}`;
    } else if (ch.type === 'email') {
      targetPreview = `${ch.smtpTo ?? '?'} via ${ch.smtpHost ?? '?'}:${ch.smtpPort ?? 587}`;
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
    const todayKey = new Date().toISOString().slice(0, 10);
    return {
      ...rule,
      remediation: rule.remediation ?? { ...DEFAULT_REMEDIATION },
      active: rt?.active ?? false,
      lastTriggeredAt: rt?.lastTriggeredAt ?? null,
      lastResolvedAt: rt?.lastResolvedAt ?? null,
      lastRemediation: rt?.lastRemediation ?? null,
      remediationsToday: rt && rt.remediationDayKey === todayKey ? rt.remediationsToday : 0,
    };
  }

  private normalizeAndValidateRemediation(
    raw?: AlertRemediationConfig,
  ): AlertRemediationConfig {
    if (!raw || !raw.enabled || raw.action === 'none') {
      return {
        enabled: false,
        action: 'none',
        target: null,
        cooldownMinutes: raw?.cooldownMinutes ?? 30,
        maxExecutionsPerDay: raw?.maxExecutionsPerDay ?? 3,
      };
    }

    const cooldownMinutes = Math.min(1_440, Math.max(15, Math.round(raw.cooldownMinutes || 30)));
    const maxExecutionsPerDay = Math.min(10, Math.max(1, Math.round(raw.maxExecutionsPerDay || 3)));
    const target = raw.target?.trim() || null;

    if (raw.action === 'disk_crictl_prune' || raw.action === 'disk_journal_vacuum') {
      return {
        enabled: true,
        action: raw.action,
        target: null,
        cooldownMinutes,
        maxExecutionsPerDay,
      };
    }

    if (raw.action === 'systemd_restart') {
      if (!target) {
        throw new ValidationError('Informe o nome do serviço systemd para auto-remediação.');
      }
      const unit = assertSafeSystemdUnit(target.endsWith('.service') ? target : `${target}.service`);
      if (PROTECTED_REMEDIATION_UNITS.has(unit.toLowerCase())) {
        throw new ValidationError(
          `A unit crítica "${unit}" é bloqueada para auto-remediação (proteção anti-lockout).`,
        );
      }
      return {
        enabled: true,
        action: raw.action,
        target: unit,
        cooldownMinutes,
        maxExecutionsPerDay,
      };
    }

    if (raw.action === 'k8s_rollout_restart') {
      if (!target) {
        throw new ValidationError(
          'Informe o alvo K8s no formato namespace/deployment/nome (ex.: rotardv-prod/deployment/api).',
        );
      }
      const parts = target.split('/').map((s) => s.trim());
      if (parts.length !== 3) {
        throw new ValidationError(
          'Alvo K8s inválido. Use o formato namespace/kind/nome (ex.: app/deployment/web).',
        );
      }
      const [ns, kindRaw, name] = parts as [string, string, string];
      assertValidK8sName(ns, 'namespace');
      assertValidK8sName(name, 'workload');
      if (ns === 'kube-system') {
        throw new ValidationError('O namespace kube-system é bloqueado para auto-remediação.');
      }
      const kind = kindRaw.toLowerCase();
      if (kind !== 'deployment' && kind !== 'statefulset' && kind !== 'daemonset') {
        throw new ValidationError('Kind K8s deve ser deployment, statefulset ou daemonset.');
      }
      return {
        enabled: true,
        action: raw.action,
        target: `${ns}/${kind}/${name}`,
        cooldownMinutes,
        maxExecutionsPerDay,
      };
    }

    if (raw.action === 'docker_restart') {
      if (!target) {
        throw new ValidationError('Informe o nome ou ID do container Docker para auto-remediação.');
      }
      assertValidDockerId(target, 'container');
      return {
        enabled: true,
        action: raw.action,
        target,
        cooldownMinutes,
        maxExecutionsPerDay,
      };
    }

    throw new ValidationError(`Ação de auto-remediação não suportada: ${String(raw.action)}`);
  }

  async getOverview(): Promise<AlertsOverviewResponse> {
    const [channels, rules, events, maintenanceWindows] = await Promise.all([
      this.loadChannels(),
      this.loadRules(),
      this.listRecentEvents(60),
      this.loadMaintenanceWindows(),
    ]);

    const nowMs = Date.now();
    const activeMaintenance =
      maintenanceWindows.find(
        (w) => Date.parse(w.startsAt) <= nowMs && Date.parse(w.endsAt) > nowMs,
      ) ?? null;

    const ruleViews = rules.map((r) => this.toRuleView(r));
    return {
      source: this.deps.vault.getSource(),
      channels: channels.map((c) => this.toChannelView(c)),
      rules: ruleViews,
      events,
      activeFiringCount: ruleViews.filter((r) => r.active).length,
      maintenanceWindows,
      activeMaintenance,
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
      ntfyServerUrl: body.ntfyServerUrl?.trim().replace(/\/+$/, '') || undefined,
      ntfyTopic: body.ntfyTopic?.trim() || undefined,
      ntfyToken: body.ntfyToken?.trim() || undefined,
      ntfyPriority: body.ntfyPriority,
      smtpHost: body.smtpHost?.trim().toLowerCase() || undefined,
      smtpPort: body.smtpPort,
      smtpSecure: body.smtpSecure,
      smtpUser: body.smtpUser?.trim() || undefined,
      smtpPass: body.smtpPass || undefined,
      smtpFrom: body.smtpFrom?.trim() || undefined,
      smtpTo: body.smtpTo?.trim() || undefined,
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
      ntfyServerUrl:
        body.ntfyServerUrl !== undefined
          ? body.ntfyServerUrl.trim().replace(/\/+$/, '') || undefined
          : current.ntfyServerUrl,
      ntfyTopic:
        body.ntfyTopic !== undefined ? body.ntfyTopic.trim() || undefined : current.ntfyTopic,
      ntfyToken:
        body.ntfyToken !== undefined ? body.ntfyToken.trim() || undefined : current.ntfyToken,
      ntfyPriority: body.ntfyPriority ?? current.ntfyPriority,
      smtpHost:
        body.smtpHost !== undefined
          ? body.smtpHost.trim().toLowerCase() || undefined
          : current.smtpHost,
      smtpPort: body.smtpPort ?? current.smtpPort,
      smtpSecure: body.smtpSecure ?? current.smtpSecure,
      smtpUser:
        body.smtpUser !== undefined ? body.smtpUser.trim() || undefined : current.smtpUser,
      smtpPass: body.smtpPass !== undefined ? body.smtpPass || undefined : current.smtpPass,
      smtpFrom:
        body.smtpFrom !== undefined ? body.smtpFrom.trim() || undefined : current.smtpFrom,
      smtpTo: body.smtpTo !== undefined ? body.smtpTo.trim() || undefined : current.smtpTo,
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
      if (initialChannel.ntfyToken) {
        msg = msg.split(initialChannel.ntfyToken).join('***');
      }
      if (initialChannel.smtpPass) {
        msg = msg.split(initialChannel.smtpPass).join('***');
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
    const remediation = this.normalizeAndValidateRemediation(body.remediation);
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
      remediation,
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
    const remediation =
      body.remediation !== undefined
        ? this.normalizeAndValidateRemediation(body.remediation)
        : current.remediation;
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
      remediation,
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
    type: AlertChannelType,
    payload: {
      webhookUrl?: string;
      telegramBotToken?: string;
      telegramChatId?: string;
      webhookHeaderName?: string;
      ntfyServerUrl?: string;
      ntfyTopic?: string;
      smtpHost?: string;
      smtpPort?: number;
      smtpFrom?: string;
      smtpTo?: string;
    },
  ): void {
    if (type === 'discord' || type === 'webhook' || type === 'slack') {
      if (!payload.webhookUrl) {
        throw new ValidationError('URL do webhook é obrigatória para este canal.');
      }
      const parsed = assertSafeHealthCheckUrl(payload.webhookUrl);
      const host = parsed.hostname.toLowerCase();
      if (type === 'discord') {
        const isDiscordHost =
          host === 'discord.com' ||
          host.endsWith('.discord.com') ||
          host === 'discordapp.com' ||
          host.endsWith('.discordapp.com');
        if (!isDiscordHost) {
          throw new ValidationError('URL do Discord deve apontar para discord.com ou discordapp.com.');
        }
      } else if (type === 'slack') {
        const isSlackHost =
          host === 'hooks.slack.com' ||
          host === 'hooks.gov-slack.com';
        if (!isSlackHost) {
          throw new ValidationError('URL do Slack deve apontar para hooks.slack.com.');
        }
      } else if (type === 'webhook' && payload.webhookHeaderName?.trim()) {
        const headerName = payload.webhookHeaderName.trim();
        if (!HEADER_NAME_RE.test(headerName)) {
          throw new ValidationError('Nome do cabeçalho HTTP deve conter apenas letras, números e hífen.');
        }
        if (FORBIDDEN_WEBHOOK_HEADERS.has(headerName.toLowerCase())) {
          throw new ValidationError(`Cabeçalho HTTP reservado não permitido: ${headerName}`);
        }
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
    } else if (type === 'ntfy') {
      const topic = payload.ntfyTopic?.trim();
      if (!topic || !NTFY_TOPIC_RE.test(topic)) {
        throw new ValidationError('Informe um tópico ntfy válido (letras, números, ".", "_" ou "-").');
      }
      const serverUrl = (payload.ntfyServerUrl?.trim() || 'https://ntfy.sh').replace(/\/+$/, '');
      assertSafeHealthCheckUrl(serverUrl);
    } else if (type === 'email') {
      if (!payload.smtpHost || !payload.smtpFrom || !payload.smtpTo) {
        throw new ValidationError('Host SMTP, remetente e destinatário são obrigatórios para canal de e-mail.');
      }
      const host = assertValidSmtpHost(payload.smtpHost);
      const port = payload.smtpPort ?? 587;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new ValidationError('Porta SMTP inválida (1-65535).');
      }
      assertSafeHealthCheckUrl(`https://${host}:${port}`, { blockPrivateNetworks: true });
    }
  }

  async evaluateNow(): Promise<AlertsOverviewResponse> {
    if (this.evaluating) {
      return this.getOverview();
    }
    this.evaluating = true;
    try {
      const [rules, channels] = await Promise.all([
        this.loadRules(),
        this.loadChannels(),
        this.loadMaintenanceWindows(),
      ]);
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

      const healthChecks =
        neededMetrics.has('health_check_down') || neededMetrics.has('ssl_cert_expiring')
          ? await this.deps.healthChecks.listWithStatus().catch(() => null)
          : null;

      const k8sPods = neededMetrics.has('k8s_pod_crash')
        ? await this.deps.k8sWorkloads.listPods().catch(() => null)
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

      const ociSummary =
        neededMetrics.has('oci_cost_threshold') && this.deps.oci
          ? await this.deps.oci.getQuickSummary().catch(() => null)
          : null;

      const dockerContainers =
        neededMetrics.has('docker_container_unhealthy') && this.deps.docker
          ? await this.deps.docker
              .getOverview()
              .then((ov) => (ov.available ? this.deps.docker!.listContainers(true) : null))
              .catch(() => null)
          : null;

      const dmesg =
        neededMetrics.has('oom_kill_detected') && this.deps.hostSystem
          ? await this.deps.hostSystem.getDmesg().catch(() => null)
          : null;

      const rebootRequired = neededMetrics.has('reboot_required')
        ? process.platform === 'linux'
          ? fs.existsSync('/var/run/reboot-required')
          : null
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
          ociSummary,
          dockerContainers,
          dmesg,
          rebootRequired,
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
      ociSummary: Awaited<ReturnType<OciCostService['getQuickSummary']>> | null;
      dockerContainers: Awaited<ReturnType<DockerService['listContainers']>> | null;
      dmesg: Awaited<ReturnType<HostSystemService['getDmesg']>> | null;
      rebootRequired: boolean | null;
    },
  ): { breached: boolean; value: number | null; message: string; unavailable?: boolean } {
    const threshold = rule.threshold ?? 1;
    const filter = rule.targetFilter?.toLowerCase() ?? null;

    switch (rule.metric) {
      case 'cpu_percent': {
        if (!ctx.snapshot) return { breached: false, value: null, message: '', unavailable: true };
        const v = ctx.snapshot.cpu.totalPercent;
        return {
          breached: v >= threshold,
          value: v,
          message: `CPU em ${v.toFixed(1)}% (limiar ${threshold}%) no host ${this.hostname}.`,
        };
      }
      case 'memory_percent': {
        if (!ctx.snapshot) return { breached: false, value: null, message: '', unavailable: true };
        const v = ctx.snapshot.memory.usedPercent;
        return {
          breached: v >= threshold,
          value: v,
          message: `Memória RAM em ${v.toFixed(1)}% (limiar ${threshold}%) no host ${this.hostname}.`,
        };
      }
      case 'disk_percent': {
        if (!ctx.snapshot || ctx.snapshot.disk.totalBytes === 0) {
          return { breached: false, value: null, message: '', unavailable: true };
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
          return { breached: false, value: null, message: '', unavailable: true };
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
        if (!ctx.healthChecks) return { breached: false, value: null, message: '', unavailable: true };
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
        if (!ctx.k8sPods) return { breached: false, value: null, message: '', unavailable: true };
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
        if (!ctx.systemdUnits) return { breached: false, value: null, message: '', unavailable: true };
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
          return { breached: false, value: null, message: '', unavailable: true };
        }
        return {
          breached: !ctx.cloudflare.healthy,
          value: ctx.cloudflare.activeConnections,
          message: `Cloudflare Tunnel (${ctx.cloudflare.mode}) desconectado ou sem conexões ativas.`,
        };
      }
      case 'ssh_login': {
        if (!ctx.network) return { breached: false, value: null, message: '', unavailable: true };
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
        const sig = firstSsh
          ? `${firstSsh.user}|${firstSsh.tty}|${firstSsh.host}|${firstSsh.startedAt}`
          : '';
        if (!this.lastKnownSshSignatures.has(rule.id)) {
          // Estabelece baseline independente por regra (respeitando targetFilter) sem disparar em logins antigos
          this.lastKnownSshSignatures.set(rule.id, sig);
          return { breached: false, value: 0, message: '' };
        }
        const prevSig = this.lastKnownSshSignatures.get(rule.id) ?? '';
        if (firstSsh && sig !== prevSig) {
          this.lastKnownSshSignatures.set(rule.id, sig);
          return {
            breached: true,
            value: 1,
            message: `Novo login SSH detectado: ${firstSsh.user}@${this.hostname} via ${firstSsh.host} (${firstSsh.tty}).`,
          };
        }
        return { breached: false, value: 0, message: '' };
      }
      case 'oci_cost_threshold': {
        if (!ctx.ociSummary || !ctx.ociSummary.configured || ctx.ociSummary.error) {
          return { breached: false, value: null, message: '', unavailable: true };
        }
        const cost = ctx.ociSummary.currentMonthCost;
        const limit = rule.threshold ?? 0.01;
        return {
          breached: cost >= limit,
          value: cost,
          message: `Custo mensal Oracle Cloud em ${ctx.ociSummary.currency} ${cost.toFixed(2)} (limiar ${ctx.ociSummary.currency} ${limit.toFixed(2)}; projeção mês: ${ctx.ociSummary.currency} ${ctx.ociSummary.projectedMonthCost.toFixed(2)}${ctx.ociSummary.topService ? `; maior serviço: ${ctx.ociSummary.topService}` : ''}).`,
        };
      }
      case 'docker_container_unhealthy': {
        if (!ctx.dockerContainers) {
          return { breached: false, value: null, message: '', unavailable: true };
        }
        const bad = ctx.dockerContainers.filter((c) => {
          if (
            filter &&
            !c.name.toLowerCase().includes(filter) &&
            !c.image.toLowerCase().includes(filter)
          ) {
            return false;
          }
          const st = c.status.toLowerCase();
          if (st.includes('unhealthy') || c.state === 'dead') return true;
          if (c.state === 'exited' && /\bexited\s+\(([1-9]\d*)\)/i.test(c.status)) return true;
          return false;
        });
        return {
          breached: bad.length >= Math.max(1, Math.round(threshold)),
          value: bad.length,
          message: `Container(s) Docker não saudáveis/em falha: ${bad
            .slice(0, 6)
            .map((c) => `${c.name} (${c.status})`)
            .join(', ')}.`,
        };
      }
      case 'ssl_cert_expiring': {
        if (!ctx.healthChecks) return { breached: false, value: null, message: '', unavailable: true };
        const minDays = Math.max(0, Math.round(rule.threshold ?? 14));
        const expiring: Array<{ name: string; days: number }> = [];
        let checkedCount = 0;
        for (const t of ctx.healthChecks.targets) {
          if (!t.enabled || !t.url.startsWith('https://')) continue;
          if (filter && !t.name.toLowerCase().includes(filter) && !t.url.toLowerCase().includes(filter)) {
            continue;
          }
          if (typeof t.tlsDaysRemaining !== 'number') continue;
          checkedCount += 1;
          if (t.tlsDaysRemaining <= minDays) {
            expiring.push({ name: t.name, days: t.tlsDaysRemaining });
          }
        }
        if (checkedCount === 0) {
          return { breached: false, value: null, message: '', unavailable: true };
        }
        expiring.sort((a, b) => a.days - b.days);
        const lowest = expiring[0]?.days ?? null;
        return {
          breached: expiring.length > 0,
          value: lowest,
          message: `Certificado(s) TLS próximos do vencimento (<= ${minDays}d): ${expiring
            .slice(0, 5)
            .map((e) => `${e.name} (${e.days <= 0 ? 'EXPIRADO' : `${e.days}d`})`)
            .join(', ')}.`,
        };
      }
      case 'oom_kill_detected': {
        if (!ctx.dmesg) return { breached: false, value: null, message: '', unavailable: true };
        const oomEntries = ctx.dmesg.entries.filter((e) =>
          /\boom[- ]?killer\b|out of memory: killed process/i.test(e.message),
        );
        const currentCount = oomEntries.length;
        if (!this.lastOomCounts.has(rule.id)) {
          this.lastOomCounts.set(rule.id, currentCount);
          return { breached: false, value: 0, message: '' };
        }
        const prevCount = this.lastOomCounts.get(rule.id) ?? 0;
        this.lastOomCounts.set(rule.id, currentCount);
        const delta = Math.max(0, currentCount - prevCount);
        const latestMsg = oomEntries[oomEntries.length - 1]?.message.slice(0, 140) ?? '';
        return {
          breached: delta >= Math.max(1, Math.round(threshold)),
          value: delta,
          message: `Kernel OOM Killer encerrou processo(s) em ${this.hostname} (+${delta} evento(s)): ${latestMsg}`,
        };
      }
      case 'reboot_required': {
        if (ctx.rebootRequired === null) {
          return { breached: false, value: null, message: '', unavailable: true };
        }
        return {
          breached: ctx.rebootRequired,
          value: ctx.rebootRequired ? 1 : 0,
          message: `O host ${this.hostname} requer reinicialização (/var/run/reboot-required presente após atualizações do sistema).`,
        };
      }
    }
  }

  private async tryAutoRemediation(
    rule: StoredAlertRule,
    state: RuleRuntimeState,
    nowMs: number,
  ): Promise<AlertRemediationResult | null> {
    const rem = rule.remediation;
    if (!rem?.enabled || rem.action === 'none') return null;

    const todayKey = new Date(nowMs).toISOString().slice(0, 10);
    if (state.remediationDayKey !== todayKey) {
      state.remediationDayKey = todayKey;
      state.remediationsToday = 0;
    }

    const remCooldownMs = Math.max(15, rem.cooldownMinutes) * 60 * 1000;
    if (state.lastRemediationMs > 0 && nowMs - state.lastRemediationMs < remCooldownMs) {
      return null;
    }
    if (state.remediationsToday >= rem.maxExecutionsPerDay) {
      return null;
    }

    state.lastRemediationMs = nowMs;
    state.remediationsToday += 1;

    const executedAt = new Date(nowMs).toISOString();
    let ok = false;
    let summary = '';

    try {
      switch (rem.action) {
        case 'disk_crictl_prune': {
          if (!this.deps.disk) throw new Error('Serviço de disco indisponível.');
          const res = await this.deps.disk.cleanup('images');
          ok = res.ok;
          summary = res.messages.join(' ') || `crictl prune concluído (${res.imagesRemoved} imagem(ns)).`;
          break;
        }
        case 'disk_journal_vacuum': {
          if (!this.deps.disk) throw new Error('Serviço de disco indisponível.');
          const res = await this.deps.disk.cleanup('journal');
          ok = res.ok;
          summary = res.messages.join(' ') || 'Limpeza de journald concluída.';
          break;
        }
        case 'systemd_restart': {
          const unit = rem.target;
          if (!unit) throw new Error('Unit systemd não especificada.');
          await this.deps.systemd.performAction(unit, 'restart');
          ok = true;
          summary = `Serviço systemd "${unit}" reiniciado automaticamente.`;
          break;
        }
        case 'k8s_rollout_restart': {
          const parts = (rem.target ?? '').split('/');
          if (parts.length !== 3) throw new Error('Alvo K8s inválido.');
          const [ns, kind, name] = parts as [string, K8sWorkloadKind, string];
          await this.deps.k8sWorkloads.restartWorkload(kind, ns, name);
          ok = true;
          summary = `Rollout restart disparado em ${ns}/${kind}/${name}.`;
          break;
        }
        case 'docker_restart': {
          if (!this.deps.docker) throw new Error('Serviço Docker indisponível.');
          const container = rem.target;
          if (!container) throw new Error('Container Docker não especificado.');
          await this.deps.docker.containerAction(container, 'restart');
          ok = true;
          summary = `Container Docker "${container}" reiniciado automaticamente.`;
          break;
        }
      }
    } catch (err) {
      ok = false;
      summary = err instanceof Error ? err.message : 'Falha desconhecida ao executar auto-remediação.';
    }

    const result: AlertRemediationResult = {
      action: rem.action,
      target: rem.target,
      ok,
      summary: summary.slice(0, 300),
      executedAt,
    };
    state.lastRemediation = result;

    if (this.deps.audit) {
      await this.deps.audit
        .record({
          actorEmail: 'system:auto-remediation',
          action: `alerts.remediation.${rem.action}`,
          resource: 'alerts',
          target: rem.target ?? rule.name,
          elevated: true,
          status: ok ? 'success' : 'error',
          ip: '127.0.0.1',
          metadata: { ruleId: rule.id, ruleName: rule.name, summary: result.summary },
        })
        .catch(() => undefined);
    }

    return result;
  }

  private async processEvaluation(
    rule: StoredAlertRule,
    res: { breached: boolean; value: number | null; message: string; unavailable?: boolean },
    channels: StoredAlertChannel[],
    nowMs: number,
  ): Promise<void> {
    // Falha transitória do coletor nunca resolve alertas ativos nem reseta breachSinceMs
    if (res.unavailable) {
      return;
    }

    const todayKey = new Date(nowMs).toISOString().slice(0, 10);
    const state = this.runtimeState.get(rule.id) ?? {
      breachSinceMs: null,
      active: false,
      lastTriggeredAt: null,
      lastResolvedAt: null,
      lastNotifiedMs: 0,
      lastRemediationMs: 0,
      remediationDayKey: todayKey,
      remediationsToday: 0,
      lastRemediation: null,
    };

    const suppressed = this.isRuleSuppressedByMaintenance(rule.id, nowMs);
    const isOneShotEvent = rule.metric === 'ssh_login' || rule.metric === 'oom_kill_detected';
    const nowIso = new Date(nowMs).toISOString();

    if (res.breached) {
      if (suppressed) {
        // Durante janela de manutenção: suprime disparo, notificações e auto-remediação
        this.runtimeState.set(rule.id, state);
        return;
      }
      if (state.breachSinceMs === null) {
        state.breachSinceMs = nowMs;
      }
      const elapsedSec = (nowMs - state.breachSinceMs) / 1000;
      const cooldownMs = rule.cooldownMinutes * 60 * 1000;
      const cooldownElapsed = state.lastNotifiedMs === 0 || nowMs - state.lastNotifiedMs >= cooldownMs;
      const shouldFire =
        elapsedSec >= rule.durationSeconds &&
        (isOneShotEvent ? cooldownElapsed : !state.active || cooldownElapsed);

      if (shouldFire) {
        state.active = !isOneShotEvent;
        state.lastTriggeredAt = nowIso;
        state.lastNotifiedMs = nowMs;
        if (isOneShotEvent) {
          state.breachSinceMs = null;
        }
        const remediationResult = await this.tryAutoRemediation(rule, state, nowMs);
        const enrichedMessage = remediationResult
          ? `${res.message} [Auto-remediação ${remediationResult.ok ? 'OK' : 'FALHOU'}: ${remediationResult.summary}]`
          : res.message;

        const notified = await this.broadcast(channels, {
          ruleName: rule.name,
          metric: rule.metric,
          severity: rule.severity,
          state: 'firing',
          message: enrichedMessage,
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
          message: enrichedMessage,
          value: res.value,
          notifiedChannels: notified,
          remediationResult,
          ts: nowIso,
        });
      }
    } else {
      state.breachSinceMs = null;
      if (state.active) {
        state.active = false;
        state.lastResolvedAt = nowIso;
        const msg = `Recuperado: ${rule.name} voltou ao estado normal em ${this.hostname}.`;
        const notified =
          rule.notifyOnRecovery && !suppressed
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
      await assertSafeResolvedUrl(ch.webhookUrl);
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

    if (ch.type === 'slack') {
      if (!ch.webhookUrl) throw new Error('Webhook Slack ausente.');
      await assertSafeResolvedUrl(ch.webhookUrl);
      const color =
        payload.state === 'resolved'
          ? '#10b981'
          : payload.severity === 'critical'
            ? '#f43f5e'
            : payload.severity === 'warning'
              ? '#f59e0b'
              : '#38bdf8';
      const label = payload.state === 'resolved' ? 'RECUPERADO' : payload.severity.toUpperCase();
      const res = await fetch(ch.webhookUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          text: `[${label}] ${payload.ruleName}`,
          attachments: [
            {
              color,
              title: `[${label}] ${payload.ruleName}`,
              text: payload.message,
              fields: [
                { title: 'Host', value: this.hostname, short: true },
                { title: 'Métrica', value: payload.metric, short: true },
                ...(payload.value !== null
                  ? [{ title: 'Valor', value: String(payload.value), short: true }]
                  : []),
              ],
              footer: 'VM Control v2',
              ts: Math.floor(Date.parse(payload.ts) / 1000) || Math.floor(Date.now() / 1000),
            },
          ],
        }),
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`Slack retornou redirecionamento HTTP ${res.status} (bloqueado por segurança).`);
      }
      if (!res.ok) throw new Error(`Slack retornou HTTP ${res.status}`);
      return;
    }

    if (ch.type === 'ntfy') {
      const topic = ch.ntfyTopic?.trim();
      if (!topic || !NTFY_TOPIC_RE.test(topic)) {
        throw new Error('Tópico ntfy inválido ou ausente.');
      }
      const serverUrl = (ch.ntfyServerUrl?.trim() || 'https://ntfy.sh').replace(/\/+$/, '');
      const targetUrl = `${serverUrl}/${encodeURIComponent(topic)}`;
      await assertSafeResolvedUrl(targetUrl);
      const priority =
        ch.ntfyPriority ??
        (payload.state === 'resolved'
          ? 2
          : payload.severity === 'critical'
            ? 5
            : payload.severity === 'warning'
              ? 4
              : 3);
      const tags =
        payload.state === 'resolved'
          ? 'white_check_mark'
          : payload.severity === 'critical'
            ? 'rotating_light'
            : payload.severity === 'warning'
              ? 'warning'
              : 'information_source';
      const title = `[${payload.state === 'resolved' ? 'RECUPERADO' : payload.severity.toUpperCase()}] ${payload.ruleName}`
        .replace(/[\r\n]+/g, ' ')
        .slice(0, 120);
      const headers: Record<string, string> = {
        'Content-Type': 'text/plain; charset=utf-8',
        Title: title,
        Priority: String(priority),
        Tags: tags,
        'User-Agent': 'VMControl-Alerts/2.0',
      };
      if (ch.ntfyToken) {
        headers.Authorization = `Bearer ${ch.ntfyToken}`;
      }
      const res = await fetch(targetUrl, {
        method: 'POST',
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(10_000),
        body: `${payload.message}\nHost: ${this.hostname} | Métrica: ${payload.metric}`,
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`ntfy retornou redirecionamento HTTP ${res.status} (bloqueado).`);
      }
      if (!res.ok) throw new Error(`ntfy retornou HTTP ${res.status}`);
      return;
    }

    if (ch.type === 'email') {
      if (!ch.smtpHost || !ch.smtpFrom || !ch.smtpTo) {
        throw new Error('Configuração SMTP incompleta para envio de e-mail.');
      }
      const statusTag = payload.state === 'resolved' ? 'RECUPERADO' : payload.severity.toUpperCase();
      await sendSmtpEmail({
        host: ch.smtpHost,
        port: ch.smtpPort ?? 587,
        secure: ch.smtpSecure,
        user: ch.smtpUser,
        pass: ch.smtpPass,
        from: ch.smtpFrom,
        to: ch.smtpTo,
        subject: `[VM Control][${statusTag}] ${payload.ruleName} (${this.hostname})`,
        text: [
          `Evento: ${statusTag} — ${payload.ruleName}`,
          `Host: ${this.hostname}`,
          `Métrica: ${payload.metric}`,
          ...(payload.value !== null ? [`Valor: ${payload.value}`] : []),
          `Horário (UTC): ${payload.ts}`,
          '',
          payload.message,
          '',
          '— VM Control v2',
        ].join('\n'),
      });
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
    await assertSafeResolvedUrl(ch.webhookUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'VMControl-Alerts/2.0',
    };
    if (
      ch.webhookHeaderName &&
      ch.webhookHeaderValue &&
      HEADER_NAME_RE.test(ch.webhookHeaderName) &&
      !FORBIDDEN_WEBHOOK_HEADERS.has(ch.webhookHeaderName.toLowerCase())
    ) {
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
          remediationResult: event.remediationResult ?? null,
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
          remediationResult: d.remediationResult ?? null,
          ts: d.ts.toISOString(),
        }));
      } catch {
        // Fallback para memória
      }
    }
    return this.memoryEvents.slice(0, limit);
  }

  async exportForTransfer(includeSecrets: boolean): Promise<{
    rules: StoredAlertRule[];
    channels: StoredAlertChannel[];
  }> {
    const [rules, channels] = await Promise.all([this.loadRules(), this.loadChannels()]);
    return {
      rules,
      channels: includeSecrets ? channels : [],
    };
  }

  async importFromTransfer(payload: {
    rules?: StoredAlertRule[];
    channels?: StoredAlertChannel[];
  }): Promise<{ rulesRestored: number; channelsRestored: number }> {
    let rulesRestored = 0;
    let channelsRestored = 0;
    if (Array.isArray(payload.rules) && payload.rules.length > 0) {
      const sanitizedRules = payload.rules.slice(0, 50).map((r) => ({
        ...r,
        id: r.id || crypto.randomUUID(),
        remediation: this.normalizeAndValidateRemediation(r.remediation),
      }));
      await this.saveRules(sanitizedRules);
      this.runtimeState.clear();
      rulesRestored = sanitizedRules.length;
    }
    if (Array.isArray(payload.channels) && payload.channels.length > 0) {
      const sanitizedChannels: StoredAlertChannel[] = [];
      for (const ch of payload.channels.slice(0, 20)) {
        try {
          this.validateChannelPayload(ch.type, ch);
          sanitizedChannels.push({
            ...ch,
            id: ch.id || crypto.randomUUID(),
          });
        } catch {
          // ignora canal inválido
        }
      }
      if (sanitizedChannels.length > 0) {
        await this.saveChannels(sanitizedChannels);
        channelsRestored = sanitizedChannels.length;
      }
    }
    return { rulesRestored, channelsRestored };
  }
}
