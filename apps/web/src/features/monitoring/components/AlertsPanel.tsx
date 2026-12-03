import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { AlertChannelType, AlertMetricType, AlertSeverity } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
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
  k8s_pod_crash: 'Pod K8s em Crash / OOM',
  systemd_unit_failed: 'Serviço Systemd Falho',
  cloudflare_down: 'Cloudflare Tunnel Offline',
  ssh_login: 'Novo Login SSH na VM',
};

const CHANNEL_LABELS: Record<AlertChannelType, string> = {
  discord: 'Discord Webhook',
  telegram: 'Telegram Bot',
  webhook: 'Webhook HTTP',
};

const EVENT_ONLY_METRICS = new Set<AlertMetricType>([
  'ssh_login',
  'cloudflare_down',
  'k8s_pod_crash',
  'systemd_unit_failed',
]);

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
  } = useAlertMutations();

  // Novo canal
  const [chName, setChName] = useState('');
  const [chType, setChType] = useState<AlertChannelType>('discord');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [webhookHeaderName, setWebhookHeaderName] = useState('');
  const [webhookHeaderValue, setWebhookHeaderValue] = useState('');

  // Nova regra
  const [ruleName, setRuleName] = useState('');
  const [ruleMetric, setRuleMetric] = useState<AlertMetricType>('cpu_percent');
  const [ruleSeverity, setRuleSeverity] = useState<AlertSeverity>('warning');
  const [ruleThreshold, setRuleThreshold] = useState('85');
  const [ruleDuration, setRuleDuration] = useState('60');
  const [ruleCooldown, setRuleCooldown] = useState('15');
  const [ruleFilter, setRuleFilter] = useState('');

  const handleCreateChannel = (e: FormEvent) => {
    e.preventDefault();
    if (!chName.trim()) return;
    createChannel.mutate(
      {
        name: chName.trim(),
        type: chType,
        enabled: true,
        webhookUrl: chType !== 'telegram' ? webhookUrl.trim() : undefined,
        telegramBotToken: chType === 'telegram' ? telegramBotToken.trim() : undefined,
        telegramChatId: chType === 'telegram' ? telegramChatId.trim() : undefined,
        webhookHeaderName: chType === 'webhook' ? webhookHeaderName.trim() || undefined : undefined,
        webhookHeaderValue: chType === 'webhook' ? webhookHeaderValue.trim() || undefined : undefined,
      },
      {
        onSuccess: () => {
          setChName('');
          setWebhookUrl('');
          setTelegramBotToken('');
          setTelegramChatId('');
          setWebhookHeaderName('');
          setWebhookHeaderValue('');
        },
      },
    );
  };

  const isEventOnlyMetric = EVENT_ONLY_METRICS.has(ruleMetric);

  const handleCreateRule = (e: FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) return;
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
      },
      {
        onSuccess: () => {
          setRuleName('');
          setRuleFilter('');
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
      {/* Canais de Notificação */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Send className="h-4 w-4 text-primary" />
              Canais de Notificação (Cofre AES-256-GCM)
            </CardTitle>
            <CardDescription>
              Tokens e URLs de webhook são criptografados em repouso no MongoDB Atlas / store 0600 e exigem PIN para alteração.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={data?.source === 'mongodb' ? 'success' : 'secondary'} className="font-mono">
              {data?.source ?? '—'}
            </Badge>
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
                <option value="telegram">Telegram Bot</option>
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
            ) : (
              <div className="space-y-2">
                <Input
                  type="password"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder={
                    chType === 'discord'
                      ? 'https://discord.com/api/webhooks/...'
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
                  {ruleMetric === 'health_check_down' ? 'Falhas seg.' : 'Limiar (%)'}
                </label>
                <Input
                  id="alert-rule-threshold"
                  type="number"
                  value={ruleThreshold}
                  onChange={(e) => setRuleThreshold(e.target.value)}
                  placeholder="85"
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
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {METRIC_LABELS[rule.metric]}
                    {rule.threshold !== null ? ` · limiar ${rule.threshold}` : ''} · duração {rule.durationSeconds}s ·
                    cooldown {rule.cooldownMinutes}m
                    {rule.targetFilter ? ` · filtro: ${rule.targetFilter}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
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
    </div>
  );
}
