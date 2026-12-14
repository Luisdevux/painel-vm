import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Wrench,
} from 'lucide-react';
import type {
  AlertChannelType,
  AlertMetricType,
  AlertRemediationAction,
  AlertRule,
  AlertSeverity,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { usePagination } from '@/core/hooks/use-pagination';
import { formatDateTime } from '@/core/utils/format';
import { useAlertMutations, useAlertsOverview } from '../hooks/use-monitoring';

const METRIC_LABELS: Record<AlertMetricType, string> = {
  cpu_percent: 'CPU Total (%)',
  memory_percent: 'Memória RAM (%)',
  disk_percent: 'Uso de Disco / (%)',
  swap_percent: 'Uso de Swap (%)',
  health_check_down: 'Health-Check Offline (falhas seg.)',
  ssl_cert_expiring: 'Certificado TLS Expirando (dias)',
  k8s_pod_crash: 'Pod K8s em Crash / OOM',
  docker_container_unhealthy: 'Container Docker Unhealthy / Falha',
  systemd_unit_failed: 'Serviço Systemd Falho',
  cloudflare_down: 'Cloudflare Tunnel Offline',
  oom_kill_detected: 'OOM Killer do Kernel Detectado',
  reboot_required: 'Reinicialização Pendente no Host',
  ssh_login: 'Novo Login SSH na VM',
  oci_cost_threshold: 'Oracle Cloud: Custo Mensal (valor)',
};

const CHANNEL_LABELS: Record<AlertChannelType, string> = {
  discord: 'Discord Webhook',
  slack: 'Slack Webhook',
  telegram: 'Telegram Bot',
  ntfy: 'ntfy Push',
  email: 'E-mail (SMTP)',
  webhook: 'Webhook HTTP',
};

const EVENT_ONLY_METRICS = new Set<AlertMetricType>([
  'ssh_login',
  'cloudflare_down',
  'k8s_pod_crash',
  'docker_container_unhealthy',
  'systemd_unit_failed',
  'oom_kill_detected',
  'reboot_required',
]);

function getThresholdLabel(metric: AlertMetricType): string {
  if (metric === 'health_check_down') return 'Falhas seg.';
  if (metric === 'ssl_cert_expiring') return 'Dias mín.';
  if (metric === 'oci_cost_threshold') return 'Valor (moeda OCI)';
  return 'Limiar (%)';
}

function getThresholdPlaceholder(metric: AlertMetricType): string {
  if (metric === 'health_check_down') return '2';
  if (metric === 'ssl_cert_expiring') return '14';
  if (metric === 'oci_cost_threshold') return '0.01';
  return '85';
}

const REMEDIATION_LABELS: Record<AlertRemediationAction, string> = {
  none: 'Nenhuma (somente notificar)',
  disk_crictl_prune: 'Limpar imagens containerd não usadas (crictl prune)',
  disk_journal_vacuum: 'Compactar logs systemd journald',
  systemd_restart: 'Reiniciar serviço systemd',
  k8s_rollout_restart: 'Rollout Restart em Workload K8s',
  docker_restart: 'Reiniciar container Docker',
};

const REMEDIATION_NEEDS_TARGET = new Set<AlertRemediationAction>([
  'systemd_restart',
  'k8s_rollout_restart',
  'docker_restart',
]);

function getRemediationPlaceholder(action: AlertRemediationAction): string {
  if (action === 'systemd_restart') return 'Ex: nginx.service';
  if (action === 'k8s_rollout_restart') return 'namespace/deployment/nome (ex: app/deployment/api)';
  if (action === 'docker_restart') return 'Nome ou ID do container (ex: meu-app)';
  return '';
}

export function AlertsPanel() {
  const confirm = useConfirm();
  const { data, isLoading, isError, error, refetch, isFetching } = useAlertsOverview();
  const [eventStateFilter, setEventStateFilter] = useState<'all' | 'firing' | 'resolved'>('all');
  const {
    evaluate,
    createChannel,
    updateChannel,
    deleteChannel,
    testChannel,
    createRule,
    updateRule,
    deleteRule,
    createMaintenance,
    deleteMaintenance,
  } = useAlertMutations();

  // Janela de manutenção / silenciamento
  const [maintOpen, setMaintOpen] = useState(false);
  const [maintReason, setMaintReason] = useState('');
  const [maintDuration, setMaintDuration] = useState<number>(60);
  const [maintShowStatus, setMaintShowStatus] = useState(true);

  // Novo canal
  const [chName, setChName] = useState('');
  const [chType, setChType] = useState<AlertChannelType>('discord');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [webhookHeaderName, setWebhookHeaderName] = useState('');
  const [webhookHeaderValue, setWebhookHeaderValue] = useState('');
  const [ntfyServerUrl, setNtfyServerUrl] = useState('https://ntfy.sh');
  const [ntfyTopic, setNtfyTopic] = useState('');
  const [ntfyToken, setNtfyToken] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpSecure, setSmtpSecure] = useState(false);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpTo, setSmtpTo] = useState('');

  // Nova regra
  const [ruleName, setRuleName] = useState('');
  const [ruleMetric, setRuleMetric] = useState<AlertMetricType>('cpu_percent');
  const [ruleSeverity, setRuleSeverity] = useState<AlertSeverity>('warning');
  const [ruleThreshold, setRuleThreshold] = useState('85');
  const [ruleDuration, setRuleDuration] = useState('60');
  const [ruleCooldown, setRuleCooldown] = useState('15');
  const [ruleFilter, setRuleFilter] = useState('');
  const [remAction, setRemAction] = useState<AlertRemediationAction>('none');
  const [remTarget, setRemTarget] = useState('');
  const [remCooldown, setRemCooldown] = useState('30');
  const [remMaxPerDay, setRemMaxPerDay] = useState('3');

  // Modal de edição de auto-remediação em regra existente
  const [editingRule, setEditingRule] = useState<AlertRule | null>(null);
  const [editRemEnabled, setEditRemEnabled] = useState(false);
  const [editRemAction, setEditRemAction] = useState<AlertRemediationAction>('none');
  const [editRemTarget, setEditRemTarget] = useState('');
  const [editRemCooldown, setEditRemCooldown] = useState('30');
  const [editRemMaxPerDay, setEditRemMaxPerDay] = useState('3');

  const openRemediationEditor = (rule: AlertRule) => {
    const r = rule.remediation;
    setEditingRule(rule);
    setEditRemEnabled(Boolean(r?.enabled && r.action !== 'none'));
    setEditRemAction(r?.action ?? 'none');
    setEditRemTarget(r?.target ?? '');
    setEditRemCooldown(String(r?.cooldownMinutes ?? 30));
    setEditRemMaxPerDay(String(r?.maxExecutionsPerDay ?? 3));
  };

  const handleSaveRemediation = (e: FormEvent) => {
    e.preventDefault();
    if (!editingRule) return;
    const enabled = editRemEnabled && editRemAction !== 'none';
    updateRule.mutate(
      {
        id: editingRule.id,
        body: {
          remediation: {
            enabled,
            action: enabled ? editRemAction : 'none',
            target:
              enabled && REMEDIATION_NEEDS_TARGET.has(editRemAction)
                ? editRemTarget.trim() || null
                : null,
            cooldownMinutes: Math.max(15, Number(editRemCooldown) || 30),
            maxExecutionsPerDay: Math.min(10, Math.max(1, Number(editRemMaxPerDay) || 3)),
          },
        },
      },
      {
        onSuccess: () => setEditingRule(null),
      },
    );
  };

  const handleCreateChannel = (e: FormEvent) => {
    e.preventDefault();
    if (!chName.trim()) return;
    const isWebhookBased = chType === 'discord' || chType === 'slack' || chType === 'webhook';
    createChannel.mutate(
      {
        name: chName.trim(),
        type: chType,
        enabled: true,
        webhookUrl: isWebhookBased ? webhookUrl.trim() : undefined,
        telegramBotToken: chType === 'telegram' ? telegramBotToken.trim() : undefined,
        telegramChatId: chType === 'telegram' ? telegramChatId.trim() : undefined,
        webhookHeaderName: chType === 'webhook' ? webhookHeaderName.trim() || undefined : undefined,
        webhookHeaderValue: chType === 'webhook' ? webhookHeaderValue.trim() || undefined : undefined,
        ntfyServerUrl: chType === 'ntfy' ? ntfyServerUrl.trim() || 'https://ntfy.sh' : undefined,
        ntfyTopic: chType === 'ntfy' ? ntfyTopic.trim() : undefined,
        ntfyToken: chType === 'ntfy' ? ntfyToken.trim() || undefined : undefined,
        smtpHost: chType === 'email' ? smtpHost.trim() : undefined,
        smtpPort: chType === 'email' ? Number(smtpPort) || 587 : undefined,
        smtpSecure: chType === 'email' ? smtpSecure : undefined,
        smtpUser: chType === 'email' ? smtpUser.trim() || undefined : undefined,
        smtpPass: chType === 'email' ? smtpPass || undefined : undefined,
        smtpFrom: chType === 'email' ? smtpFrom.trim() : undefined,
        smtpTo: chType === 'email' ? smtpTo.trim() : undefined,
      },
      {
        onSuccess: () => {
          setChName('');
          setWebhookUrl('');
          setTelegramBotToken('');
          setTelegramChatId('');
          setWebhookHeaderName('');
          setWebhookHeaderValue('');
          setNtfyTopic('');
          setNtfyToken('');
          setSmtpPass('');
        },
      },
    );
  };

  const handleCreateMaintenance = (e: FormEvent) => {
    e.preventDefault();
    if (!maintReason.trim()) return;
    createMaintenance.mutate(
      {
        reason: maintReason.trim(),
        durationMinutes: maintDuration,
        ruleIds: [],
        showOnStatusPage: maintShowStatus,
      },
      {
        onSuccess: () => {
          setMaintReason('');
          setMaintOpen(false);
        },
      },
    );
  };

  const isEventOnlyMetric = EVENT_ONLY_METRICS.has(ruleMetric);

  const handleCreateRule = (e: FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) return;
    const remEnabled = remAction !== 'none';
    createRule.mutate(
      {
        name: ruleName.trim(),
        metric: ruleMetric,
        severity: ruleSeverity,
        enabled: true,
        threshold: isEventOnlyMetric ? null : ruleThreshold.trim() ? Number(ruleThreshold) : null,
        durationSeconds: Math.max(0, Number(ruleDuration) || 0),
        cooldownMinutes: Math.max(1, Number(ruleCooldown) || 15),
        targetFilter: ruleFilter.trim() || null,
        notifyOnRecovery: ruleMetric !== 'ssh_login',
        remediation: remEnabled
          ? {
              enabled: true,
              action: remAction,
              target: REMEDIATION_NEEDS_TARGET.has(remAction) ? remTarget.trim() || null : null,
              cooldownMinutes: Math.max(15, Number(remCooldown) || 30),
              maxExecutionsPerDay: Math.min(10, Math.max(1, Number(remMaxPerDay) || 3)),
            }
          : {
              enabled: false,
              action: 'none',
              target: null,
              cooldownMinutes: 30,
              maxExecutionsPerDay: 3,
            },
      },
      {
        onSuccess: () => {
          setRuleName('');
          setRuleFilter('');
          setRemAction('none');
          setRemTarget('');
        },
      },
    );
  };

  const filteredEvents = useMemo(() => {
    return (data?.events ?? []).filter(
      (ev) => eventStateFilter === 'all' || ev.state === eventStateFilter,
    );
  }, [data?.events, eventStateFilter]);

  const eventsPagination = usePagination(filteredEvents, {
    defaultPageSize: 15,
    resetKey: eventStateFilter,
  });

  if (isError) {
    return (
      <QueryErrorCard
        error={error}
        title="Erro ao carregar alertas e canais"
        onRetry={() => void refetch()}
        isRetrying={isFetching}
      />
    );
  }

  if (isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }

  return (
    <div className="space-y-4">
      {/* Banner de Janelas de Manutenção / Silenciamento */}
      {data?.maintenanceWindows && data.maintenanceWindows.length > 0 && (
        <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-amber-700 dark:text-amber-300">
              <BellOff className="h-4 w-4" />
              Manutenção Ativa — Alertas e auto-remediações silenciados
            </div>
          </div>
          <div className="space-y-1.5">
            {data.maintenanceWindows.map((mw) => (
              <div
                key={mw.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/20 bg-background/60 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{mw.reason}</span>
                    {mw.showOnStatusPage && (
                      <Badge variant="warning" className="text-[10px]">
                        Visível na Status Page
                      </Badge>
                    )}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    Até {formatDateTime(mw.endsAt)} · criado por {mw.createdBy}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={deleteMaintenance.isPending}
                  onClick={() => deleteMaintenance.mutate(mw.id)}
                >
                  Encerrar Agora (PIN)
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Canais de Notificação */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Send className="h-4 w-4 text-primary" />
              Canais de Notificação (Cofre AES-256-GCM)
            </CardTitle>
            <CardDescription>
              Tokens, credenciais SMTP e URLs de webhook são criptografados em repouso no MongoDB Atlas / store 0600 e exigem PIN para alteração.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={data?.source === 'mongodb' ? 'success' : 'secondary'} className="font-mono">
              {data?.source ?? '—'}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setMaintOpen(true)}
              title="Silenciar alertas durante janelas de manutenção ou deploy"
            >
              <BellOff className="h-3.5 w-3.5" />
              Manutenção
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={evaluate.isPending}
              onClick={() => evaluate.mutate()}
            >
              <Play className="h-3.5 w-3.5" />
              {evaluate.isPending ? 'Avaliando...' : 'Avaliar Regras Agora'}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleCreateChannel} className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
            <div className="grid gap-2 sm:grid-cols-[190px_1fr]">
              <select
                aria-label="Tipo de canal"
                value={chType}
                onChange={(e) => setChType(e.target.value as AlertChannelType)}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
              >
                <option value="discord">Discord Webhook</option>
                <option value="slack">Slack Webhook</option>
                <option value="telegram">Telegram Bot</option>
                <option value="ntfy">ntfy Push (Mobile/Desktop)</option>
                <option value="email">E-mail (SMTP)</option>
                <option value="webhook">Webhook HTTP Genérico</option>
              </select>
              <Input
                value={chName}
                onChange={(e) => setChName(e.target.value)}
                placeholder="Nome do canal (ex: Discord Infra Ops)"
                className="text-xs"
              />
            </div>

            {chType === 'telegram' ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  type="password"
                  value={telegramBotToken}
                  onChange={(e) => setTelegramBotToken(e.target.value)}
                  placeholder="Bot Token (ex: 123456789:ABCdef...)"
                  className="font-mono text-xs"
                />
                <Input
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="Chat ID (ex: -1001234567890 ou 987654321)"
                  className="font-mono text-xs"
                />
              </div>
            ) : chType === 'ntfy' ? (
              <div className="grid gap-2 sm:grid-cols-3">
                <Input
                  value={ntfyServerUrl}
                  onChange={(e) => setNtfyServerUrl(e.target.value)}
                  placeholder="https://ntfy.sh"
                  className="font-mono text-xs"
                />
                <Input
                  value={ntfyTopic}
                  onChange={(e) => setNtfyTopic(e.target.value)}
                  placeholder="Tópico secreto (ex: vm-prod-alertas)"
                  className="font-mono text-xs"
                />
                <Input
                  type="password"
                  value={ntfyToken}
                  onChange={(e) => setNtfyToken(e.target.value)}
                  placeholder="Token Bearer opcional (tk_...)"
                  className="font-mono text-xs"
                />
              </div>
            ) : chType === 'email' ? (
              <div className="space-y-2">
                <div className="grid gap-2 sm:grid-cols-[1fr_110px_auto]">
                  <Input
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="Host SMTP (ex: smtp.resend.com ou smtp.gmail.com)"
                    className="font-mono text-xs"
                  />
                  <Input
                    type="number"
                    min={1}
                    max={65535}
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    placeholder="587"
                    className="font-mono text-xs"
                  />
                  <label className="flex items-center gap-2 rounded-md border bg-background px-2.5 text-xs">
                    <Switch checked={smtpSecure} onCheckedChange={setSmtpSecure} />
                    <span>TLS 465</span>
                  </label>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    placeholder="Usuário SMTP (opcional)"
                    className="font-mono text-xs"
                  />
                  <Input
                    type="password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder="Senha / App Password SMTP"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    type="email"
                    value={smtpFrom}
                    onChange={(e) => setSmtpFrom(e.target.value)}
                    placeholder="Remetente (ex: alertas@seudominio.com)"
                    className="font-mono text-xs"
                  />
                  <Input
                    type="email"
                    value={smtpTo}
                    onChange={(e) => setSmtpTo(e.target.value)}
                    placeholder="Destinatário (ex: admin@seudominio.com)"
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <Input
                  type="password"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder={
                    chType === 'discord'
                      ? 'https://discord.com/api/webhooks/...'
                      : chType === 'slack'
                        ? 'https://hooks.slack.com/services/...'
                        : 'https://hooks.exemplo.com/alerta'
                  }
                  className="font-mono text-xs"
                />
                {chType === 'webhook' && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      value={webhookHeaderName}
                      onChange={(e) => setWebhookHeaderName(e.target.value)}
                      placeholder="Header opcional (ex: Authorization)"
                      className="font-mono text-xs"
                    />
                    <Input
                      type="password"
                      value={webhookHeaderValue}
                      onChange={(e) => setWebhookHeaderValue(e.target.value)}
                      placeholder="Valor do header opcional (ex: Bearer ...)"
                      className="font-mono text-xs"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" size="sm" className="h-8 w-full sm:w-auto" disabled={createChannel.isPending || !chName.trim()}>
                <Plus className="h-3.5 w-3.5" /> Salvar Canal (PIN)
              </Button>
            </div>
          </form>

          {!data?.channels.length ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Nenhum canal cadastrado. Adicione um Discord Webhook, Telegram Bot ou Webhook HTTP para receber alertas proativos.
            </p>
          ) : (
            <div className="space-y-2">
              {data.channels.map((ch) => (
                <div
                  key={ch.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{ch.name}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {CHANNEL_LABELS[ch.type]}
                      </Badge>
                      {ch.lastTestOk === true && <Badge variant="success">Teste OK</Badge>}
                      {ch.lastTestOk === false && <Badge variant="destructive">Falha no teste</Badge>}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {ch.targetPreview}
                      {ch.lastError ? ` · Erro: ${ch.lastError}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={ch.enabled}
                      disabled={updateChannel.isPending}
                      onCheckedChange={(enabled) => updateChannel.mutate({ id: ch.id, body: { enabled } })}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={testChannel.isPending}
                      onClick={() => testChannel.mutate(ch.id)}
                    >
                      <Send className="h-3 w-3" /> Testar
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-rose-500"
                      disabled={deleteChannel.isPending}
                      onClick={async () => {
                        if (await confirm(`Remover canal "${ch.name}"?`)) {
                          deleteChannel.mutate(ch.id);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Regras de Alerta */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-amber-500" />
            Regras de Monitoramento ({data?.rules.length ?? 0})
          </CardTitle>
          <CardDescription>
            Avaliadas automaticamente a cada 30 segundos com suporte a duração mínima, cooldown anti-spam e aviso de recuperação.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleCreateRule} className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="space-y-1 lg:col-span-2">
              <label htmlFor="alert-rule-name" className="text-[11px] font-medium text-muted-foreground">
                Nome da Regra
              </label>
              <Input
                id="alert-rule-name"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder="Ex: CPU acima de 85%"
                className="text-xs"
              />
            </div>

            <div className="space-y-1 lg:col-span-2">
              <label htmlFor="alert-rule-metric" className="text-[11px] font-medium text-muted-foreground">
                Métrica / Evento
              </label>
              <select
                id="alert-rule-metric"
                value={ruleMetric}
                onChange={(e) => setRuleMetric(e.target.value as AlertMetricType)}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                {(Object.keys(METRIC_LABELS) as AlertMetricType[]).map((m) => (
                  <option key={m} value={m}>
                    {METRIC_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="alert-rule-severity" className="text-[11px] font-medium text-muted-foreground">
                Severidade
              </label>
              <select
                id="alert-rule-severity"
                value={ruleSeverity}
                onChange={(e) => setRuleSeverity(e.target.value as AlertSeverity)}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="critical">Critical</option>
              </select>
            </div>

            {!isEventOnlyMetric && (
              <div className="space-y-1">
                <label htmlFor="alert-rule-threshold" className="text-[11px] font-medium text-muted-foreground">
                  {getThresholdLabel(ruleMetric)}
                </label>
                <Input
                  id="alert-rule-threshold"
                  type="number"
                  step={ruleMetric === 'oci_cost_threshold' ? 'any' : '1'}
                  min={0}
                  value={ruleThreshold}
                  onChange={(e) => setRuleThreshold(e.target.value)}
                  placeholder={getThresholdPlaceholder(ruleMetric)}
                  className="font-mono text-xs"
                />
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="alert-rule-duration" className="text-[11px] font-medium text-muted-foreground">
                Duração mín. (s)
              </label>
              <Input
                id="alert-rule-duration"
                type="number"
                min={0}
                value={ruleDuration}
                onChange={(e) => setRuleDuration(e.target.value)}
                placeholder="60"
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="alert-rule-cooldown" className="text-[11px] font-medium text-muted-foreground">
                Cooldown (min)
              </label>
              <Input
                id="alert-rule-cooldown"
                type="number"
                min={1}
                value={ruleCooldown}
                onChange={(e) => setRuleCooldown(e.target.value)}
                placeholder="15"
                className="font-mono text-xs"
              />
            </div>

            <div className={`space-y-1 ${isEventOnlyMetric ? 'sm:col-span-2 lg:col-span-3' : 'sm:col-span-2 lg:col-span-3'}`}>
              <label htmlFor="alert-rule-filter" className="text-[11px] font-medium text-muted-foreground">
                Filtro opcional (namespace, unit ou URL)
              </label>
              <Input
                id="alert-rule-filter"
                value={ruleFilter}
                onChange={(e) => setRuleFilter(e.target.value)}
                placeholder="Ex: minecraft-server, k3s.service"
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1 sm:col-span-2 lg:col-span-2">
              <label htmlFor="alert-rule-rem-action" className="text-[11px] font-medium text-muted-foreground">
                Auto-Remediação opcional (ação segura)
              </label>
              <select
                id="alert-rule-rem-action"
                value={remAction}
                onChange={(e) => setRemAction(e.target.value as AlertRemediationAction)}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                {(Object.keys(REMEDIATION_LABELS) as AlertRemediationAction[]).map((a) => (
                  <option key={a} value={a}>
                    {REMEDIATION_LABELS[a]}
                  </option>
                ))}
              </select>
            </div>

            {REMEDIATION_NEEDS_TARGET.has(remAction) && (
              <div className="space-y-1 sm:col-span-2 lg:col-span-2">
                <label htmlFor="alert-rule-rem-target" className="text-[11px] font-medium text-muted-foreground">
                  Alvo da Auto-Remediação
                </label>
                <Input
                  id="alert-rule-rem-target"
                  value={remTarget}
                  onChange={(e) => setRemTarget(e.target.value)}
                  placeholder={getRemediationPlaceholder(remAction)}
                  className="font-mono text-xs"
                />
              </div>
            )}

            {remAction !== 'none' && (
              <>
                <div className="space-y-1">
                  <label htmlFor="alert-rule-rem-cd" className="text-[11px] font-medium text-muted-foreground">
                    Cooldown ação (min ≥ 15)
                  </label>
                  <Input
                    id="alert-rule-rem-cd"
                    type="number"
                    min={15}
                    value={remCooldown}
                    onChange={(e) => setRemCooldown(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="alert-rule-rem-max" className="text-[11px] font-medium text-muted-foreground">
                    Limite/dia (1–10)
                  </label>
                  <Input
                    id="alert-rule-rem-max"
                    type="number"
                    min={1}
                    max={10}
                    value={remMaxPerDay}
                    onChange={(e) => setRemMaxPerDay(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              </>
            )}

            <div className="flex items-end">
              <Button type="submit" size="sm" className="h-9 w-full" disabled={createRule.isPending || !ruleName.trim()}>
                <Plus className="h-3.5 w-3.5" /> Nova Regra
              </Button>
            </div>
          </form>

          <div className="space-y-2">
            {(data?.rules ?? []).map((rule) => (
              <div
                key={rule.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {rule.active ? (
                      <Badge variant="destructive" className="gap-1">
                        <ShieldAlert className="h-3 w-3" /> ATIVO
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px]">
                        OK
                      </Badge>
                    )}
                    <span className="font-semibold">{rule.name}</span>
                    <Badge
                      variant={
                        rule.severity === 'critical'
                          ? 'destructive'
                          : rule.severity === 'warning'
                            ? 'warning'
                            : 'secondary'
                      }
                      className="text-[10px] uppercase"
                    >
                      {rule.severity}
                    </Badge>
                    {rule.remediation?.enabled && rule.remediation.action !== 'none' && (
                      <Badge variant="outline" className="gap-1 border-sky-500/40 text-[10px] text-sky-500">
                        <Wrench className="h-2.5 w-2.5" />
                        Auto-ação ({rule.remediationsToday ?? 0}/{rule.remediation.maxExecutionsPerDay})
                      </Badge>
                    )}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {METRIC_LABELS[rule.metric]}
                    {rule.threshold !== null ? ` · limiar ${rule.threshold}` : ''} · duração {rule.durationSeconds}s ·
                    cooldown {rule.cooldownMinutes}m
                    {rule.targetFilter ? ` · filtro: ${rule.targetFilter}` : ''}
                    {rule.remediation?.enabled && rule.remediation.action !== 'none'
                      ? ` · ação: ${rule.remediation.action}${rule.remediation.target ? ` (${rule.remediation.target})` : ''}`
                      : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    onClick={() => openRemediationEditor(rule)}
                    title="Configurar auto-remediação para esta regra"
                  >
                    <Wrench className="h-3 w-3" />
                    <span className="hidden sm:inline">Auto-ação</span>
                  </Button>
                  <Switch
                    checked={rule.enabled}
                    disabled={updateRule.isPending}
                    onCheckedChange={(enabled) => updateRule.mutate({ id: rule.id, body: { enabled } })}
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                    disabled={deleteRule.isPending}
                    onClick={async () => {
                      if (await confirm(`Remover regra "${rule.name}"?`)) {
                        deleteRule.mutate(rule.id);
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Histórico de Incidentes */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Histórico de Incidentes ({filteredEvents.length})</CardTitle>
            <CardDescription>Eventos disparados e recuperações registradas (TTL 90 dias no Atlas).</CardDescription>
          </div>
          <div className="flex items-center gap-1">
            {(
              [
                ['all', 'Todos'],
                ['firing', 'Disparados'],
                ['resolved', 'Recuperados'],
              ] as const
            ).map(([val, label]) => (
              <Button
                key={val}
                type="button"
                size="sm"
                variant={eventStateFilter === val ? 'default' : 'outline'}
                className="h-7 px-2.5 text-xs"
                onClick={() => setEventStateFilter(val)}
              >
                {label}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {!filteredEvents.length ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Nenhum incidente encontrado para o filtro selecionado.
            </p>
          ) : (
            <>
              <div className="space-y-2 text-xs">
                {eventsPagination.pageItems.map((ev) => (
                  <div key={ev.id} className="rounded-lg border p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {ev.state === 'firing' ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-rose-500" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        )}
                        <Badge variant={ev.state === 'firing' ? 'destructive' : 'success'} className="text-[10px]">
                          {ev.state === 'firing' ? 'DISPARADO' : 'RECUPERADO'}
                        </Badge>
                        <span className="font-semibold">{ev.ruleName}</span>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground">{formatDateTime(ev.ts)}</span>
                    </div>
                    <p className="mt-1 text-muted-foreground">{ev.message}</p>
                    {ev.remediationResult && (
                      <div
                        className={`mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[10px] ${
                          ev.remediationResult.ok
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                            : 'border-rose-500/30 bg-rose-500/10 text-rose-500'
                        }`}
                      >
                        <Wrench className="h-2.5 w-2.5" />
                        <span>
                          Auto-remediação ({ev.remediationResult.action}): {ev.remediationResult.summary}
                        </span>
                      </div>
                    )}
                    {ev.notifiedChannels.length > 0 && (
                      <div className="mt-1 font-mono text-[10px] text-sky-400">
                        Notificado em: {ev.notifiedChannels.join(', ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <DataTablePagination
                page={eventsPagination.page}
                pageSize={eventsPagination.pageSize}
                total={eventsPagination.total}
                onPageChange={eventsPagination.setPage}
                onPageSizeChange={eventsPagination.setPageSize}
              />
            </>
          )}
        </CardContent>
      </Card>

      {/* Dialog de Janela de Manutenção */}
      <Dialog open={maintOpen} onOpenChange={setMaintOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BellOff className="h-4 w-4 text-amber-500" />
              Ativar Janela de Manutenção
            </DialogTitle>
            <DialogDescription>
              Silencia disparos de alertas e auto-remediações durante deploys ou reinicializações programadas.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateMaintenance} className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="maint-reason" className="text-xs font-medium text-muted-foreground">
                Motivo da Manutenção
              </label>
              <Input
                id="maint-reason"
                value={maintReason}
                onChange={(e) => setMaintReason(e.target.value)}
                placeholder="Ex: Atualização de kernel e reinicialização do K3s"
                className="text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                <Clock className="h-3 w-3" /> Duração
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { label: '15 min', mins: 15 },
                  { label: '1 hora', mins: 60 },
                  { label: '4 horas', mins: 240 },
                  { label: '24 horas', mins: 1440 },
                ].map((opt) => (
                  <Button
                    key={opt.mins}
                    type="button"
                    size="sm"
                    variant={maintDuration === opt.mins ? 'default' : 'outline'}
                    className="h-8 text-xs"
                    onClick={() => setMaintDuration(opt.mins)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs">
              <div>
                <div className="font-medium">Mostrar aviso na Status Page pública</div>
                <div className="text-[11px] text-muted-foreground">
                  Exibe banner de manutenção programada para visitantes.
                </div>
              </div>
              <Switch checked={maintShowStatus} onCheckedChange={setMaintShowStatus} />
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setMaintOpen(false)}>
                Cancelar
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={createMaintenance.isPending || maintReason.trim().length < 2}
              >
                Silenciar Alertas (PIN)
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(editingRule)} onOpenChange={(open) => !open && setEditingRule(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Wrench className="h-4 w-4 text-sky-500" />
              Auto-Remediação — {editingRule?.name}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Execute uma ação segura automaticamente quando esta regra disparar. Toda execução é auditada, limitada por cooldown (≥ 15 min) e cota diária anti-loop.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveRemediation} className="space-y-3 text-xs">
            <div className="flex items-center justify-between rounded-lg border bg-muted/20 px-3 py-2">
              <span className="font-medium">Ativar auto-remediação nesta regra</span>
              <Switch checked={editRemEnabled} onCheckedChange={setEditRemEnabled} />
            </div>

            {editRemEnabled && (
              <>
                <div className="space-y-1">
                  <label htmlFor="edit-rem-action" className="font-medium">
                    Ação permitida
                  </label>
                  <select
                    id="edit-rem-action"
                    value={editRemAction}
                    onChange={(e) => setEditRemAction(e.target.value as AlertRemediationAction)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                  >
                    {(Object.keys(REMEDIATION_LABELS) as AlertRemediationAction[]).map((a) => (
                      <option key={a} value={a}>
                        {REMEDIATION_LABELS[a]}
                      </option>
                    ))}
                  </select>
                </div>

                {REMEDIATION_NEEDS_TARGET.has(editRemAction) && (
                  <div className="space-y-1">
                    <label htmlFor="edit-rem-target" className="font-medium">
                      Alvo
                    </label>
                    <Input
                      id="edit-rem-target"
                      value={editRemTarget}
                      onChange={(e) => setEditRemTarget(e.target.value)}
                      placeholder={getRemediationPlaceholder(editRemAction)}
                      className="font-mono text-xs"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="edit-rem-cd" className="font-medium">
                      Cooldown mínimo (min)
                    </label>
                    <Input
                      id="edit-rem-cd"
                      type="number"
                      min={15}
                      max={1440}
                      value={editRemCooldown}
                      onChange={(e) => setEditRemCooldown(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="edit-rem-max" className="font-medium">
                      Máx. execuções / dia
                    </label>
                    <Input
                      id="edit-rem-max"
                      type="number"
                      min={1}
                      max={10}
                      value={editRemMaxPerDay}
                      onChange={(e) => setEditRemMaxPerDay(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
              </>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setEditingRule(null)}>
                Cancelar
              </Button>
              <Button type="submit" size="sm" disabled={updateRule.isPending}>
                {updateRule.isPending ? 'Salvando...' : 'Salvar Auto-Remediação (PIN)'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
