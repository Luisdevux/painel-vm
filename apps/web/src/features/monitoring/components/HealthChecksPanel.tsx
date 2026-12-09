import { useEffect, useState, type FormEvent } from 'react';
import {
  BarChart3,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Play,
  Plus,
  Radar,
  Radio,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import type { HealthCheckDiscoveredCandidate, HealthCheckHistoryRange } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { cn } from '@/core/utils/cn';
import { formatDateTime } from '@/core/utils/format';
import { monitoringApi } from '../api/monitoring.api';
import {
  useCreateHealthCheckMutation,
  useDeleteHealthCheckMutation,
  useHealthCheckHistory,
  useHealthChecks,
  useRunHealthChecksMutation,
  useStatusPageConfig,
  useUpdateHealthCheckMutation,
  useUpdateStatusPageConfigMutation,
} from '../hooks/use-monitoring';

export function HealthChecksPanel() {
  const confirm = useConfirm();
  const { data, isLoading, isError, error, refetch, isFetching } = useHealthChecks();
  const runNow = useRunHealthChecksMutation();
  const createTarget = useCreateHealthCheckMutation();
  const updateTarget = useUpdateHealthCheckMutation();
  const deleteTarget = useDeleteHealthCheckMutation();
  const statusPageQuery = useStatusPageConfig();
  const saveStatusPage = useUpdateStatusPageConfigMutation();

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [historyRange, setHistoryRange] = useState<HealthCheckHistoryRange>('24h');
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<HealthCheckDiscoveredCandidate[] | null>(null);

  const [spEnabled, setSpEnabled] = useState(false);
  const [spTitle, setSpTitle] = useState('Status dos Serviços');
  const [spSubtitle, setSpSubtitle] = useState('Monitoramento contínuo de disponibilidade e latência.');
  const [spMessage, setSpMessage] = useState('');
  const [spShowIncidents, setSpShowIncidents] = useState(true);
  const [showStatusSettings, setShowStatusSettings] = useState(false);

  useEffect(() => {
    if (!statusPageQuery.data) return;
    setSpEnabled(statusPageQuery.data.enabled);
    setSpTitle(statusPageQuery.data.title);
    setSpSubtitle(statusPageQuery.data.subtitle);
    setSpMessage(statusPageQuery.data.customMessage ?? '');
    setSpShowIncidents(statusPageQuery.data.showIncidentHistory);
  }, [statusPageQuery.data]);

  const historyQuery = useHealthCheckHistory(expandedId, historyRange);

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      const res = await monitoringApi.discoverHealthChecks();
      setDiscovered(res.candidates);
      if (res.candidates.length === 0) {
        toast.info('Nenhum domínio público encontrado no Tunnel ou nos Ingresses K8s.');
      }
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao auto-descobrir domínios.');
    } finally {
      setDiscovering(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) return;
    createTarget.mutate(
      { name: name.trim(), url: url.trim(), enabled: true, publicVisible: false },
      {
        onSuccess: () => {
          setName('');
          setUrl('');
        },
      },
    );
  };

  const handleSaveStatusPage = (e: FormEvent) => {
    e.preventDefault();
    saveStatusPage.mutate({
      enabled: spEnabled,
      title: spTitle.trim() || 'Status dos Serviços',
      subtitle: spSubtitle.trim(),
      customMessage: spMessage.trim() ? spMessage.trim() : null,
      showIncidentHistory: spShowIncidents,
    });
  };

  const publicVisibleCount = (data?.targets ?? []).filter((t) => t.publicVisible).length;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Radio className="h-4 w-4 text-sky-500" />
              Status Page Pública (<code className="font-mono text-xs">/status</code>)
            </CardTitle>
            <CardDescription>
              Publique um painel somente leitura sem login apenas para os serviços marcados como públicos abaixo ({publicVisibleCount} selecionado{publicVisibleCount === 1 ? '' : 's'}).
            </CardDescription>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Badge variant={statusPageQuery.data?.enabled ? 'success' : 'secondary'}>
              {statusPageQuery.data?.enabled ? 'Ativa' : 'Desativada'}
            </Badge>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowStatusSettings((v) => !v)}
            >
              {showStatusSettings ? 'Ocultar opções' : 'Configurar'}
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href="/status" target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Abrir /status
              </a>
            </Button>
          </div>
        </CardHeader>

        {showStatusSettings && (
          <CardContent className="border-t pt-4">
            <form onSubmit={handleSaveStatusPage} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2.5">
                <div>
                  <p className="text-sm font-medium">Ativar Status Page Pública</p>
                  <p className="text-xs text-muted-foreground">
                    Quando ativa, <code className="font-mono">/status</code> e{' '}
                    <code className="font-mono">/api/public/status</code> ficam acessíveis sem sessão.
                  </p>
                </div>
                <Switch checked={spEnabled} onCheckedChange={setSpEnabled} aria-label="Ativar Status Page Pública" />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="sp-title">
                    Título da página
                  </label>
                  <Input
                    id="sp-title"
                    value={spTitle}
                    onChange={(e) => setSpTitle(e.target.value)}
                    maxLength={80}
                    placeholder="Status dos Serviços"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium" htmlFor="sp-subtitle">
                    Subtítulo
                  </label>
                  <Input
                    id="sp-subtitle"
                    value={spSubtitle}
                    onChange={(e) => setSpSubtitle(e.target.value)}
                    maxLength={180}
                    placeholder="Monitoramento contínuo de disponibilidade"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium" htmlFor="sp-msg">
                  Aviso operacional (opcional — ex.: janela de manutenção)
                </label>
                <Input
                  id="sp-msg"
                  value={spMessage}
                  onChange={(e) => setSpMessage(e.target.value)}
                  maxLength={300}
                  placeholder="Deixe vazio para não exibir banner de aviso"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Switch
                    checked={spShowIncidents}
                    onCheckedChange={setSpShowIncidents}
                    aria-label="Exibir eventos recentes de falha na página pública"
                  />
                  Exibir histórico sanitizado de quedas nas últimas 24h
                </label>
                <Button type="submit" size="sm" disabled={saveStatusPage.isPending}>
                  <Save className="h-3.5 w-3.5" />
                  {saveStatusPage.isPending ? 'Salvando...' : 'Salvar Status Page (PIN)'}
                </Button>
              </div>

              <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-muted-foreground">
                <strong className="text-foreground">Dica Cloudflare Access:</strong> se o domínio do painel exigir login Zero Trust na raiz, crie uma regra <em>Bypass</em> no Cloudflare Access para os caminhos{' '}
                <code className="font-mono">/status</code> e{' '}
                <code className="font-mono">/api/public/status</code> (ou exponha via subdomínio dedicado).
              </p>
            </form>
          </CardContent>
        )}
      </Card>

    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-emerald-500" />
            Health-Checks HTTP, Latência & SLA
          </CardTitle>
          <CardDescription>
            Sondagem periódica a cada 60s com histórico persistido no MongoDB (TTL 35d). Clique em SLA para ver latência P95 em 24h, 7d ou 30d.
          </CardDescription>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Badge variant={data?.source === 'mongodb' ? 'success' : 'secondary'} className="font-mono">
            {data?.source ?? '—'}
          </Badge>
          <Button
            size="sm"
            variant="outline"
            disabled={discovering}
            onClick={() => void handleDiscover()}
            title="Descobrir URLs ativas no Cloudflare Tunnel e nos Ingresses K8s desta VM"
          >
            {discovering ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Radar className="h-3.5 w-3.5" />
            )}
            Auto-descobrir
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={runNow.isPending}
            onClick={() => runNow.mutate()}
          >
            <Play className="h-3.5 w-3.5" />
            {runNow.isPending ? 'Testando...' : 'Testar Agora'}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleSubmit} className="grid gap-2 sm:grid-cols-[1fr_1.6fr_auto]">
          <Input
            placeholder="Nome (ex: API Produção)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            placeholder="https://app.seudominio.com/health"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="font-mono text-xs"
          />
          <Button type="submit" size="sm" className="h-9" disabled={createTarget.isPending}>
            <Plus className="h-4 w-4" /> Adicionar
          </Button>
        </form>

        {discovered && (
          <div className="space-y-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-sky-700 dark:text-sky-300">
                Domínios auto-descobertos nesta VM ({discovered.length})
              </span>
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                aria-label="Fechar lista de domínios descobertos"
                onClick={() => setDiscovered(null)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
            {discovered.length === 0 ? (
              <p className="text-muted-foreground">Nenhum domínio público detectado.</p>
            ) : (
              <div className="space-y-1.5">
                {discovered.map((cand) => {
                  const alreadyInList =
                    cand.alreadyExists ||
                    (data?.targets ?? []).some(
                      (t) => t.url.replace(/\/+$/, '').toLowerCase() === cand.url.replace(/\/+$/, '').toLowerCase(),
                    );
                  return (
                    <div
                      key={cand.url}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border bg-card/80 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{cand.name}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {cand.source === 'cloudflare-tunnel'
                              ? 'Cloudflare Tunnel'
                              : cand.source === 'k8s-ingress'
                                ? 'K8s Ingress'
                                : 'Painel'}
                          </Badge>
                        </div>
                        <div className="truncate font-mono text-[11px] text-muted-foreground">
                          {cand.url}
                        </div>
                      </div>
                      {alreadyInList ? (
                        <Badge variant="secondary" className="text-[10px]">
                          Já monitorado
                        </Badge>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-xs"
                          disabled={createTarget.isPending}
                          onClick={() =>
                            createTarget.mutate({
                              name: cand.name,
                              url: cand.url,
                              enabled: true,
                              publicVisible: false,
                            })
                          }
                        >
                          <Plus className="h-3 w-3" /> Monitorar (PIN)
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {isError ? (
          <QueryErrorCard
            error={error}
            title="Erro ao carregar health-checks"
            onRetry={() => void refetch()}
            isRetrying={isFetching}
          />
        ) : isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : !data?.targets.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Nenhum endpoint cadastrado.
          </p>
        ) : (
          <div className="space-y-3">
            {data.targets.map((target) => {
              const ok = target.latest?.ok ?? null;
              const isExpanded = expandedId === target.id;
              return (
                <div
                  key={target.id}
                  className="rounded-lg border p-3.5 transition-colors hover:bg-muted/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'h-2.5 w-2.5 rounded-full',
                            ok === true
                              ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                              : ok === false
                                ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)]'
                                : 'bg-muted-foreground',
                          )}
                        />
                        <span className="font-medium">{target.name}</span>
                        {target.latest?.statusCode != null && target.latest.statusCode > 0 && (
                          <Badge variant={ok ? 'success' : 'destructive'} className="font-mono text-[10px]">
                            HTTP {target.latest.statusCode}
                          </Badge>
                        )}
                      </div>
                      <a
                        href={target.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex max-w-full items-center gap-1 break-all font-mono text-xs text-muted-foreground hover:text-foreground"
                      >
                        {target.url}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
                      <div className="text-right">
                        <div className="font-semibold">
                          {target.latest ? `${target.latest.latencyMs} ms` : '—'}
                          {target.avgLatencyMs != null && (
                            <span className="ml-1 text-[10px] text-muted-foreground">
                              (méd {target.avgLatencyMs}ms)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          SLA 24h: {target.uptime24hPercent !== null ? `${target.uptime24hPercent}%` : '—'}
                        </div>
                      </div>
                      <Button
                        variant={target.publicVisible ? 'secondary' : 'outline'}
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={updateTarget.isPending}
                        onClick={() =>
                          updateTarget.mutate({
                            id: target.id,
                            body: { publicVisible: !target.publicVisible },
                          })
                        }
                        title={
                          target.publicVisible
                            ? 'Visível na Status Page pública /status (clique para ocultar)'
                            : 'Oculto na Status Page pública /status (clique para exibir)'
                        }
                      >
                        {target.publicVisible ? (
                          <Eye className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 text-muted-foreground" />
                        )}
                        <span className="hidden sm:inline">
                          {target.publicVisible ? 'Público' : 'Privado'}
                        </span>
                      </Button>
                      <Button
                        variant={isExpanded ? 'default' : 'outline'}
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => setExpandedId(isExpanded ? null : target.id)}
                        title="Ver gráfico de latência e SLA"
                      >
                        <BarChart3 className="h-3.5 w-3.5" /> SLA
                      </Button>
                      {data.source === 'mongodb' && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          disabled={deleteTarget.isPending}
                          aria-label={`Remover endpoint ${target.name}`}
                          onClick={async () => {
                            if (await confirm(`Remover monitoramento do endpoint "${target.name}"?`)) {
                              if (expandedId === target.id) setExpandedId(null);
                              deleteTarget.mutate(target.id);
                            }
                          }}
                          title="Remover endpoint (PIN)"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Mini status bar dos últimos checks */}
                  {target.history.length > 0 && (
                    <div className="mt-3 flex items-center gap-1">
                      {target.history.map((sample, idx) => (
                        <div
                          key={`${sample.ts}-${idx}`}
                          title={`${formatDateTime(sample.ts)} · ${sample.ok ? 'OK' : 'FALHA'} · ${sample.statusCode ?? 'err'} · ${sample.latencyMs}ms`}
                          className={cn(
                            'h-4 flex-1 rounded-xs transition-opacity hover:opacity-80',
                            sample.ok ? 'bg-emerald-500/80' : 'bg-rose-500/80',
                          )}
                        />
                      ))}
                    </div>
                  )}

                  {target.latest?.error && (
                    <p className="mt-2 font-mono text-[11px] text-rose-400">
                      Último erro: {target.latest.error}
                    </p>
                  )}

                  {/* Gráfico expandido de Latência (ms) & SLA */}
                  {isExpanded && (
                    <div className="mt-3 space-y-3 rounded-lg border bg-background/60 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                          <Badge variant="outline">
                            SLA: {historyQuery.data?.slaPercent != null ? `${historyQuery.data.slaPercent}%` : '—'}
                          </Badge>
                          <Badge variant="outline">
                            Média: {historyQuery.data?.avgLatencyMs != null ? `${historyQuery.data.avgLatencyMs} ms` : '—'}
                          </Badge>
                          <Badge variant="outline">
                            P95: {historyQuery.data?.p95LatencyMs != null ? `${historyQuery.data.p95LatencyMs} ms` : '—'}
                          </Badge>
                          <span className="text-muted-foreground">
                            {historyQuery.data?.totalChecks ?? 0} checks ({historyQuery.data?.failedChecks ?? 0} falhas)
                          </span>
                        </div>
                        <div className="flex gap-1">
                          {(['24h', '7d', '30d'] as const).map((r) => (
                            <Button
                              key={r}
                              size="sm"
                              variant={historyRange === r ? 'default' : 'outline'}
                              className="h-6 px-2 font-mono text-[11px]"
                              onClick={() => setHistoryRange(r)}
                            >
                              {r}
                            </Button>
                          ))}
                        </div>
                      </div>

                      {historyQuery.isError ? (
                        <QueryErrorCard
                          error={historyQuery.error}
                          title="Erro ao carregar histórico SLA"
                          onRetry={() => void historyQuery.refetch()}
                          isRetrying={historyQuery.isFetching}
                        />
                      ) : historyQuery.isLoading ? (
                        <Skeleton className="h-44 w-full" />
                      ) : !historyQuery.data?.points.length ? (
                        <p className="py-6 text-center text-xs text-muted-foreground">
                          Sem amostras suficientes no período {historyRange}.
                        </p>
                      ) : (
                        <div className="h-44">
                          <ResponsiveContainer width="100%" height={176} minWidth={0}>
                            <AreaChart
                              data={historyQuery.data.points.map((pt) => ({
                                time: new Date(pt.ts).toLocaleTimeString('pt-BR', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                }),
                                fullTime: formatDateTime(pt.ts),
                                latencyMs: pt.latencyMs,
                                ok: pt.ok,
                              }))}
                              margin={{ top: 6, right: 12, left: -10, bottom: 0 }}
                            >
                              <defs>
                                <linearGradient id={`hcLat-${target.id}`} x1="0" y1="0" x2="0" y2="1">
                                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                                </linearGradient>
                              </defs>
                              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                              <XAxis dataKey="time" tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }} minTickGap={24} />
                              <YAxis tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }} unit="ms" />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: 'var(--popover)',
                                  border: '1px solid var(--border)',
                                  borderRadius: '8px',
                                  fontSize: '11px',
                                  color: 'var(--popover-foreground)',
                                }}
                                labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                                formatter={(val) => [
                                  val == null || Number.isNaN(Number(val)) ? '—' : `${Number(val)} ms`,
                                  'Latência',
                                ]}
                              />
                              <Area
                                type="monotone"
                                dataKey="latencyMs"
                                stroke="#10b981"
                                fill={`url(#hcLat-${target.id})`}
                                strokeWidth={2}
                                isAnimationActive={false}
                              />
                            </AreaChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
    </div>
  );
}
