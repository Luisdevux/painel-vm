import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Coins,
  Cpu,
  HardDrive,
  Network,
  RefreshCw,
  Settings2,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { OciCostRange } from '@vmcontrol/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { formatDateTime } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { formatOciCurrency, ociApi } from '../api/oci.api';
import { OciSetupCard } from '../components/OciSetupCard';

const RANGE_LABELS: Record<OciCostRange, string> = {
  mtd: 'Mês Atual',
  '30d': '30 dias',
  '90d': '90 dias',
};

export function OracleCloudPage() {
  const { data: session } = useAuthSession();
  const isOwner = Boolean(session?.isOwner);

  const [range, setRange] = useState<OciCostRange>('mtd');
  const [activeTab, setActiveTab] = useState('costs');
  const [forceRefreshOnce, setForceRefreshOnce] = useState(false);

  const configQuery = useQuery({
    queryKey: queryKeys.oci.config,
    queryFn: ociApi.getConfig,
    staleTime: 30_000,
  });

  const configured = Boolean(configQuery.data?.configured);

  const costsQuery = useQuery({
    queryKey: queryKeys.oci.costs(range),
    queryFn: async () => {
      const shouldForce = forceRefreshOnce;
      if (shouldForce) setForceRefreshOnce(false);
      return ociApi.getCosts(range, shouldForce);
    },
    enabled: configured,
    staleTime: 60_000,
  });

  const ov = costsQuery.data;
  const currency = ov?.currency || configQuery.data?.currencyHint || 'BRL';

  const handleManualRefresh = () => {
    setForceRefreshOnce(true);
    void costsQuery.refetch();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Oracle Cloud (OCI) & Custos"
        description="Monitoramento real de faturamento (Usage API), projeção mensal, Guardião Always Free para contas Pay as You Go e alertas automáticos."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {configured && (
              <>
                <div className="flex rounded-md border bg-muted/40 p-0.5">
                  {(['mtd', '30d', '90d'] as const).map((r) => (
                    <Button
                      key={r}
                      size="sm"
                      variant={range === r ? 'default' : 'ghost'}
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setRange(r)}
                    >
                      {RANGE_LABELS[r]}
                    </Button>
                  ))}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={costsQuery.isFetching}
                  onClick={handleManualRefresh}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', costsQuery.isFetching && 'animate-spin')} />
                  Atualizar
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" asChild>
              <Link to="/monitoring?tab=alerts">
                <Bell className="h-3.5 w-3.5" /> Alertas de Custo
              </Link>
            </Button>
          </div>
        }
      />

      {configQuery.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : configQuery.isError ? (
        <Card className="border-rose-500/40 bg-rose-500/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-5 text-xs">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <div>
                <p className="font-semibold text-rose-500">Falha ao carregar configuração Oracle Cloud</p>
                <p className="mt-0.5 text-muted-foreground">
                  {configQuery.error instanceof ApiClientError
                    ? configQuery.error.message
                    : 'Erro de comunicação com a API do painel.'}
                </p>
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={() => void configQuery.refetch()}>
              <RefreshCw className="h-3.5 w-3.5" /> Tentar novamente
            </Button>
          </CardContent>
        </Card>
      ) : !configured ? (
        <OciSetupCard
          config={configQuery.data}
          isOwner={isOwner}
          onConfigured={() => setActiveTab('costs')}
        />
      ) : (
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="flex-wrap">
            <TabsTrigger value="costs" className="gap-1.5">
              <Coins className="h-3.5 w-3.5" /> Custos &amp; Detalhamento
            </TabsTrigger>
            <TabsTrigger value="always-free" className="gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" /> Guardião Always Free &amp; Recursos
              {(ov?.resources.warnings.length ?? 0) > 0 && (
                <Badge variant="warning" className="ml-0.5 h-4 px-1.5 font-mono text-[10px]">
                  {ov!.resources.warnings.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="config" className="gap-1.5">
              <Settings2 className="h-3.5 w-3.5" /> Configuração API
            </TabsTrigger>
          </TabsList>

          {/* ABA 1: CUSTOS & GRÁFICOS */}
          <TabsContent value="costs" className="space-y-4">
            {costsQuery.isError ? (
              <QueryErrorCard
                error={costsQuery.error}
                title="Erro ao consultar Oracle Cloud Usage API"
                onRetry={handleManualRefresh}
                isRetrying={costsQuery.isFetching}
              />
            ) : costsQuery.isLoading || !ov ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Skeleton className="h-24 w-full" />
                  <Skeleton className="h-24 w-full" />
                  <Skeleton className="h-24 w-full" />
                  <Skeleton className="h-24 w-full" />
                </div>
                <Skeleton className="h-72 w-full" />
              </div>
            ) : (
              <>
                {/* Banner de Status Always Free / Tenancy */}
                <div
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs',
                    ov.isAlwaysFreeZero
                      ? 'border-emerald-500/30 bg-emerald-500/5'
                      : 'border-amber-500/40 bg-amber-500/10',
                  )}
                >
                  <div className="flex items-center gap-2.5">
                    {ov.isAlwaysFreeZero ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                    )}
                    <div>
                      <p className="font-semibold">
                        {ov.isAlwaysFreeZero
                          ? 'Conta dentro do Always Free neste mês (nenhuma cobrança registrada)'
                          : `Cobrança ativa detectada no mês atual: ${formatOciCurrency(ov.currentMonthCost, currency)}`}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Tenancy: <span className="font-mono">{ov.tenancyName || 'OCI'}</span> · Região:{' '}
                        <span className="font-mono">{ov.region}</span> · Atualizado em{' '}
                        <span className="font-mono">{formatDateTime(ov.fetchedAt)}</span>
                        {ov.cached ? ' (cache 15 min)' : ''}
                      </p>
                    </div>
                  </div>
                  <Badge variant={ov.isAlwaysFreeZero ? 'success' : 'warning'} className="font-mono">
                    {ov.isAlwaysFreeZero ? 'Always Free OK' : 'Cobrança PAYG'}
                  </Badge>
                </div>

                {/* 4 KPIs Principais */}
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Card>
                    <CardContent className="p-4">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        Gasto Mês Atual (MTD)
                      </div>
                      <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
                        {formatOciCurrency(ov.currentMonthCost, currency)}
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        Período selecionado ({RANGE_LABELS[range]}):{' '}
                        <span className="font-mono">{formatOciCurrency(ov.rangeTotalCost, currency)}</span>
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        <span>Projeção Fechamento</span>
                        <TrendingUp className="h-3.5 w-3.5" />
                      </div>
                      <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
                        {formatOciCurrency(ov.projectedMonthCost, currency)}
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        Estimativa linear baseada nos dias corridos do mês
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardContent className="p-4">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        Mês Anterior
                      </div>
                      <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
                        {formatOciCurrency(ov.previousMonthCost, currency)}
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        Variação:{' '}
                        <span className="font-mono">
                          {ov.monthDeltaPercent !== null
                            ? `${ov.monthDeltaPercent > 0 ? '+' : ''}${ov.monthDeltaPercent}%`
                            : '—'}
                        </span>
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardContent className="p-4">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        Média Diária (Mês)
                      </div>
                      <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
                        {formatOciCurrency(ov.dailyAverageCost, currency)}
                      </div>
                      <div className="mt-1 text-[11px] text-muted-foreground">
                        {ov.byService.length} serviço(s) com registro de uso
                      </div>
                    </CardContent>
                  </Card>
                </div>

                {/* Gráfico Diário + Breakdown por Serviço */}
                <div className="grid items-start gap-4 lg:grid-cols-12">
                  <Card className="lg:col-span-8">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">
                        Evolução Diária de Custos ({RANGE_LABELS[range]})
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Dados direto da OCI Usage API (`RequestSummarizedUsages`, granularidade diária).
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {ov.dailyPoints.length === 0 ? (
                        <p className="py-16 text-center text-xs text-muted-foreground">
                          Nenhum registro diário retornado para este período.
                        </p>
                      ) : (
                        <div className="h-64 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart data={ov.dailyPoints} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.5} />
                              <XAxis
                                dataKey="date"
                                tickFormatter={(d: string) => d.slice(5)}
                                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                              />
                              <YAxis
                                tickFormatter={(v: number) => `${v.toFixed(2)}`}
                                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                                width={54}
                              />
                              <Tooltip
                                formatter={(value) => [
                                  formatOciCurrency(Number(value ?? 0), currency),
                                  'Custo',
                                ]}
                                labelFormatter={(label) => `Dia ${String(label ?? '')}`}
                                contentStyle={{
                                  backgroundColor: 'var(--card)',
                                  borderColor: 'var(--border)',
                                  color: 'var(--foreground)',
                                  borderRadius: '8px',
                                  fontSize: '12px',
                                }}
                              />
                              <Bar dataKey="amount" fill="var(--primary)" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </CardContent>
                  </Card>

                  <Card className="lg:col-span-4">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">Custo por Serviço</CardTitle>
                      <CardDescription className="text-xs">
                        Distribuição no período ({RANGE_LABELS[range]}).
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3 text-xs">
                      {ov.byService.length === 0 ? (
                        <p className="py-10 text-center text-muted-foreground">
                          Sem serviços faturados no período.
                        </p>
                      ) : (
                        ov.byService.map((svc) => (
                          <div key={svc.service} className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium">{svc.service}</span>
                              <span className="shrink-0 font-mono tabular-nums">
                                {formatOciCurrency(svc.amount, currency)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{ width: `${Math.max(svc.amount > 0 ? 4 : 0, Math.min(100, svc.sharePercent))}%` }}
                              />
                            </div>
                          </div>
                        ))
                      )}
                    </CardContent>
                  </Card>
                </div>

                {/* Orçamentos OCI (Budgets) */}
                {(ov.budgets.length > 0 || ov.budgetsWarning) && (
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">Orçamentos OCI (Budgets)</CardTitle>
                      <CardDescription className="text-xs">
                        Orçamentos ativos cadastrados diretamente na sua conta Oracle Cloud.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="text-xs">
                      {ov.budgetsWarning && ov.budgets.length === 0 ? (
                        <p className="text-muted-foreground">{ov.budgetsWarning}</p>
                      ) : (
                        <div className="grid gap-3 md:grid-cols-2">
                          {ov.budgets.map((b) => {
                            const pct =
                              b.amount > 0 && b.actualSpend !== null
                                ? Math.round((b.actualSpend / b.amount) * 100)
                                : 0;
                            return (
                              <div key={b.id} className="space-y-2 rounded-lg border p-3">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold">{b.displayName}</span>
                                  <Badge variant="outline" className="font-mono text-[10px]">
                                    {b.resetPeriod}
                                  </Badge>
                                </div>
                                <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] text-muted-foreground">
                                  <span>
                                    Atual:{' '}
                                    <strong className="text-foreground">
                                      {b.actualSpend !== null
                                        ? formatOciCurrency(b.actualSpend, currency)
                                        : '—'}
                                    </strong>
                                  </span>
                                  <span>Limite: {formatOciCurrency(b.amount, currency)}</span>
                                  {b.forecastedSpend !== null && (
                                    <span>
                                      Previsão: {formatOciCurrency(b.forecastedSpend, currency)}
                                    </span>
                                  )}
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                                  <div
                                    className={cn(
                                      'h-full rounded-full',
                                      pct >= 100
                                        ? 'bg-rose-500'
                                        : pct >= 80
                                          ? 'bg-amber-500'
                                          : 'bg-emerald-500',
                                    )}
                                    style={{ width: `${Math.min(100, pct)}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )}

                {/* Tabela Detalhada de SKUs do Mês Atual */}
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">
                      Consumo &amp; SKUs do Mês Atual ({ov.bySku.length})
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Mostra tanto itens gratuitos do Always Free quanto qualquer item com cobrança ativa.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="p-0">
                    {ov.bySku.length === 0 ? (
                      <p className="py-10 text-center text-xs text-muted-foreground">
                        Nenhum SKU registrado para o mês atual ainda.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b bg-muted/40 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                              <th className="px-4 py-2.5">Serviço / SKU</th>
                              <th className="px-4 py-2.5 text-right">Consumo</th>
                              <th className="px-4 py-2.5 text-right">Custo</th>
                              <th className="px-4 py-2.5 text-right">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {ov.bySku.map((sku, i) => (
                              <tr key={`${sku.service}-${sku.skuName}-${i}`} className="hover:bg-muted/20">
                                <td className="px-4 py-2.5">
                                  <div className="font-medium">{sku.skuName}</div>
                                  <div className="font-mono text-[11px] text-muted-foreground">
                                    {sku.service}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono tabular-nums">
                                  {sku.quantity.toLocaleString('pt-BR')} {sku.unit}
                                </td>
                                <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                                  {formatOciCurrency(sku.amount, currency)}
                                </td>
                                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                                  <Badge variant={sku.isAlwaysFree ? 'success' : 'warning'} className="text-[10px]">
                                    {sku.isAlwaysFree ? 'Always Free' : 'Faturado'}
                                  </Badge>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </>
            )}
          </TabsContent>

          {/* ABA 2: GUARDIÃO ALWAYS FREE & RECURSOS */}
          <TabsContent value="always-free" className="space-y-4">
            {costsQuery.isError ? (
              <Card className="border-rose-500/40 bg-rose-500/5">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 py-5 text-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
                    <div>
                      <p className="font-semibold text-rose-500">Falha ao carregar cotas Always Free</p>
                      <p className="mt-0.5 text-muted-foreground">
                        {costsQuery.error instanceof ApiClientError
                          ? costsQuery.error.message
                          : 'Erro ao consultar a Oracle Cloud.'}
                      </p>
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={handleManualRefresh}>
                    <RefreshCw className="h-3.5 w-3.5" /> Tentar novamente
                  </Button>
                </CardContent>
              </Card>
            ) : costsQuery.isLoading || !ov ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <>
                {ov.resources.warnings.length > 0 && (
                  <Card className="border-amber-500/40 bg-amber-500/5">
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center gap-2 text-sm text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="h-4 w-4" />
                        Atenção Pay as You Go — Possíveis Geradores de Custo
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-1.5 text-xs">
                      {ov.resources.warnings.map((w, idx) => (
                        <div key={idx} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </CardContent>
                  </Card>
                )}

                {/* Medidores Always Free */}
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-sm">
                      <ShieldCheck className="h-4 w-4 text-emerald-500" />
                      Guardião de Franquia Oracle Always Free
                    </CardTitle>
                    <CardDescription className="text-xs">
                      Comparação do consumo mensal e recursos provisionados frente aos limites gratuitos da Oracle Cloud.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="grid gap-3 md:grid-cols-2">
                    {ov.alwaysFreeQuotas.map((q) => (
                      <div key={q.id} className="space-y-2 rounded-lg border bg-muted/15 p-3.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{q.label}</span>
                          <Badge
                            variant={
                              q.status === 'exceeded'
                                ? 'destructive'
                                : q.status === 'warning'
                                  ? 'warning'
                                  : 'success'
                            }
                            className="font-mono text-[10px]"
                          >
                            {q.percent}%
                          </Badge>
                        </div>
                        <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                          <span>
                            <strong>{q.used.toLocaleString('pt-BR')}</strong> {q.unit}
                          </span>
                          <span className="text-muted-foreground">
                            Limite: {q.limit.toLocaleString('pt-BR')} {q.unit}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all',
                              q.status === 'exceeded'
                                ? 'bg-rose-500'
                                : q.status === 'warning'
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500',
                            )}
                            style={{ width: `${Math.min(100, q.percent)}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-muted-foreground">{q.detail}</p>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                {/* Inventário de Recursos da Tenancy */}
                {ov.resources.permissionWarning ? (
                  <Card>
                    <CardContent className="py-5 text-xs text-muted-foreground">
                      {ov.resources.permissionWarning}
                    </CardContent>
                  </Card>
                ) : (
                  <div className="grid items-start gap-4 lg:grid-cols-3">
                    {/* Compute Instances */}
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="flex items-center gap-2 text-sm">
                          <Cpu className="h-4 w-4 text-primary" /> Instâncias ({ov.resources.instances.length})
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2 text-xs">
                        {ov.resources.instances.length === 0 ? (
                          <p className="py-4 text-center text-muted-foreground">Nenhuma instância listada.</p>
                        ) : (
                          ov.resources.instances.map((inst) => (
                            <div key={inst.id} className="space-y-1 rounded-md border p-2.5 font-mono">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-semibold">{inst.displayName}</span>
                                <Badge variant={inst.lifecycleState === 'RUNNING' ? 'success' : 'secondary'} className="text-[10px]">
                                  {inst.lifecycleState}
                                </Badge>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                <span>{inst.shape}</span>
                                {inst.ocpus !== null && <span>· {inst.ocpus} OCPU</span>}
                                {inst.memoryInGBs !== null && <span>· {inst.memoryInGBs} GB</span>}
                              </div>
                              {!inst.isAlwaysFreeShape && (
                                <Badge variant="warning" className="text-[10px]">
                                  Shape Pago
                                </Badge>
                              )}
                            </div>
                          ))
                        )}
                      </CardContent>
                    </Card>

                    {/* Volumes */}
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="flex items-center gap-2 text-sm">
                          <HardDrive className="h-4 w-4 text-primary" /> Volumes ({ov.resources.totalStorageGb} GB)
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2 text-xs">
                        {ov.resources.volumes.length === 0 ? (
                          <p className="py-4 text-center text-muted-foreground">Nenhum volume listado.</p>
                        ) : (
                          ov.resources.volumes.map((v) => (
                            <div key={v.id} className="space-y-1 rounded-md border p-2.5 font-mono">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate font-semibold">{v.displayName}</span>
                                <Badge variant="outline" className="text-[10px] uppercase">
                                  {v.kind}
                                </Badge>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                                <span>{v.sizeInGBs} GB</span>
                                {v.vpusPerGB !== null && (
                                  <span className={v.vpusPerGB > 10 ? 'text-amber-500 font-semibold' : ''}>
                                    {v.vpusPerGB} VPUs/GB
                                  </span>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </CardContent>
                    </Card>

                    {/* Public IPs */}
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="flex items-center gap-2 text-sm">
                          <Network className="h-4 w-4 text-primary" /> IPs Reservados ({ov.resources.publicIps.length})
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-2 text-xs">
                        {ov.resources.publicIps.length === 0 ? (
                          <p className="py-4 text-center text-muted-foreground">Nenhum IP reservado.</p>
                        ) : (
                          ov.resources.publicIps.map((ip) => (
                            <div key={ip.id} className="flex items-center justify-between gap-2 rounded-md border p-2.5 font-mono">
                              <div className="min-w-0">
                                <div className="truncate font-semibold">{ip.ipAddress}</div>
                                <div className="truncate text-[10px] text-muted-foreground">{ip.displayName}</div>
                              </div>
                              <Badge variant={ip.assigned ? 'success' : 'warning'} className="text-[10px]">
                                {ip.assigned ? 'Em uso' : 'Ocioso'}
                              </Badge>
                            </div>
                          ))
                        )}
                      </CardContent>
                    </Card>
                  </div>
                )}
              </>
            )}
          </TabsContent>

          {/* ABA 3: CONFIGURAÇÃO API */}
          <TabsContent value="config">
            <OciSetupCard config={configQuery.data} isOwner={isOwner} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
