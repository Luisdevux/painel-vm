import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Globe,
  HardDriveDownload,
  RefreshCw,
  ShieldAlert,
  Users,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CloudflareAnalyticsRange } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { monitoringApi } from '../api/monitoring.api';

function formatCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

const STATUS_BAR_COLORS: Record<string, string> = {
  '2xx': 'bg-emerald-500',
  '3xx': 'bg-sky-500',
  '4xx': 'bg-amber-500',
  '5xx': 'bg-rose-500',
  other: 'bg-zinc-500',
};

export function CloudflareAnalyticsTab({ apiConfigured }: { apiConfigured: boolean }) {
  const [range, setRange] = useState<CloudflareAnalyticsRange>('24h');

  const query = useQuery({
    queryKey: queryKeys.monitoring.cloudflareAnalytics(range),
    queryFn: () => monitoringApi.getCloudflareAnalytics(range),
    enabled: apiConfigured,
    staleTime: 60_000,
  });

  if (!apiConfigured) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
        Configure o API Token na aba <strong>Config API</strong> para visualizar gráficos de tráfego, cache e ameaças da Cloudflare.
      </p>
    );
  }

  if (query.isError) {
    return (
      <QueryErrorCard
        error={query.error}
        title="Erro ao consultar Analytics Cloudflare (GraphQL)"
        onRetry={() => void query.refetch()}
        isRetrying={query.isFetching}
      />
    );
  }

  if (query.isLoading || !query.data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  const data = query.data;

  if (data.permissionError) {
    return (
      <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="space-y-1">
          <p className="font-semibold">Permissão adicional necessária no Token Cloudflare</p>
          <p>{data.permissionError}</p>
        </div>
      </div>
    );
  }

  const tooltipStyle = {
    backgroundColor: 'var(--popover)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    fontSize: '12px',
    color: 'var(--popover-foreground)',
  };

  const totalStatusReqs = data.statusBreakdown.reduce((acc, s) => acc + s.requests, 0) || 1;
  const savedPercent =
    data.totals.bytes > 0
      ? ((data.totals.cachedBytes / data.totals.bytes) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-4">
      {/* Barra de período */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg border bg-muted/30 p-1">
          {(['24h', '7d'] as const).map((r) => (
            <Button
              key={r}
              type="button"
              size="sm"
              variant={range === r ? 'default' : 'ghost'}
              className="h-7 px-3 font-mono text-xs"
              onClick={() => setRange(r)}
            >
              {r === '24h' ? 'Últimas 24h' : 'Últimos 7 dias'}
            </Button>
          ))}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-8 text-xs"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${query.isFetching ? 'animate-spin' : ''}`} />
          Atualizar Dados
        </Button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-lg border bg-card/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Activity className="h-3.5 w-3.5 text-sky-500" /> Requisições
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums">
            {formatCompact(data.totals.requests)}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {formatCompact(data.totals.pageViews)} pageviews
          </div>
        </div>

        <div className="rounded-lg border bg-card/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Zap className="h-3.5 w-3.5 text-emerald-500" /> Cache Hit
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-500">
            {data.totals.cacheHitPercent.toFixed(1)}%
          </div>
          <div className="text-[11px] text-muted-foreground">
            {formatCompact(data.totals.cachedRequests)} em cache
          </div>
        </div>

        <div className="rounded-lg border bg-card/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <HardDriveDownload className="h-3.5 w-3.5 text-violet-500" /> Banda Total
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums">
            {formatBytes(data.totals.bytes)}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {formatBytes(data.totals.cachedBytes)} economizados ({savedPercent}%)
          </div>
        </div>

        <div className="rounded-lg border bg-card/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Users className="h-3.5 w-3.5 text-amber-500" /> Visitantes Únicos
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums">
            {formatCompact(data.totals.uniques)}
          </div>
          <div className="text-[11px] text-muted-foreground">IPs distintos ({range})</div>
        </div>

        <div className="col-span-2 rounded-lg border bg-card/60 p-3 sm:col-span-1">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <ShieldAlert className="h-3.5 w-3.5 text-rose-500" /> Ameaças Barradas
          </div>
          <div className="mt-1 font-mono text-xl font-bold tabular-nums text-rose-500">
            {formatCompact(data.totals.threats)}
          </div>
          <div className="text-[11px] text-muted-foreground">bloqueios na borda</div>
        </div>
      </div>

      {/* Gráficos Recharts */}
      {data.series.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
          Sem volume HTTP registrado na Cloudflare para o período selecionado ({range}).
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="min-w-0 rounded-lg border bg-card/50 p-4">
            <div className="mb-2">
              <h4 className="text-sm font-semibold">Requisições HTTP (Total vs. Cache)</h4>
              <p className="text-[11px] text-muted-foreground">
                Volume processado na borda Cloudflare sem atingir sua VM quando em cache.
              </p>
            </div>
            <div className="h-60">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <AreaChart data={data.series} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="cfReqGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#38bdf8" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="cfCacheGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={18} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickFormatter={(v) => formatCompact(Number(v))} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="requests" name="Total" stroke="#38bdf8" fill="url(#cfReqGrad)" strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="cachedRequests" name="Em Cache" stroke="#10b981" fill="url(#cfCacheGrad)" strokeWidth={2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="min-w-0 rounded-lg border bg-card/50 p-4">
            <div className="mb-2">
              <h4 className="text-sm font-semibold">Tráfego de Banda (Total vs. Economizada)</h4>
              <p className="text-[11px] text-muted-foreground">
                Bytes transferidos aos visitantes vs. servidos direto do cache edge.
              </p>
            </div>
            <div className="h-60">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <AreaChart data={data.series} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="cfBytesGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#a855f7" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#a855f7" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={18} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} tickFormatter={(v) => formatBytes(Number(v), 0)} width={58} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(val, name) => [formatBytes(Number(val) || 0), String(name)]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="bytes" name="Banda Total" stroke="#a855f7" fill="url(#cfBytesGrad)" strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="cachedBytes" name="Banda em Cache" stroke="#10b981" fill="none" strokeWidth={2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Breakdown HTTP + Top Países */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-2.5 rounded-lg border bg-card/50 p-4">
          <div>
            <h4 className="text-sm font-semibold">Códigos de Resposta HTTP</h4>
            <p className="text-[11px] text-muted-foreground">
              Proporção de respostas 2xx (OK), 3xx (Redirect), 4xx (Cliente) e 5xx (Erro).
            </p>
          </div>
          {data.statusBreakdown.length === 0 ? (
            <p className="text-xs text-muted-foreground">Sem dados de status no período.</p>
          ) : (
            <div className="space-y-2">
              {data.statusBreakdown.map((item) => {
                const pct = Math.min(100, (item.requests / totalStatusReqs) * 100);
                return (
                  <div key={item.group} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between font-mono">
                      <span className="font-semibold uppercase">{item.group}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {formatCompact(item.requests)} ({pct.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${STATUS_BAR_COLORS[item.group] ?? 'bg-primary'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-2.5 rounded-lg border bg-card/50 p-4">
          <div>
            <h4 className="flex items-center gap-1.5 text-sm font-semibold">
              <Globe className="h-4 w-4 text-primary" /> Top Países de Origem
            </h4>
            <p className="text-[11px] text-muted-foreground">
              Origem geográfica das requisições recebidas na borda Cloudflare.
            </p>
          </div>
          {data.topCountries.length === 0 ? (
            <p className="text-xs text-muted-foreground">Sem dados geográficos no período.</p>
          ) : (
            <div className="space-y-1.5 font-mono text-xs">
              {data.topCountries.map((c) => (
                <div
                  key={c.country}
                  className="flex items-center justify-between gap-2 rounded border bg-muted/20 px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      {c.country}
                    </Badge>
                    <span className="whitespace-nowrap text-muted-foreground">{formatBytes(c.bytes)}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-semibold tabular-nums">{formatCompact(c.requests)} req</span>
                    {c.threats > 0 && (
                      <Badge variant="destructive" className="text-[10px]">
                        {c.threats} ameaça(s)
                      </Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
