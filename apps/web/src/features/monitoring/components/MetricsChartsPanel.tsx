import { useEffect, useMemo, useState } from 'react';
import { Radio } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HostMetricSnapshot, MetricsRange } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { formatBytes, formatBytesPerSec } from '@/core/utils/format';
import { useMetricsHistory, useTopConsumers } from '../hooks/use-monitoring';

const RANGES: Array<{ value: MetricsRange; label: string }> = [
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '6h', label: '6h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

function formatAxisTime(iso: string, range: MetricsRange, isLive: boolean): string {
  const d = new Date(iso);
  if (isLive) {
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  if (range === '7d' || range === '30d') {
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function MetricsChartsPanel() {
  const [range, setRange] = useState<MetricsRange>('1h');
  const [liveMode, setLiveMode] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [livePoints, setLivePoints] = useState<HostMetricSnapshot[]>([]);

  const { data, isLoading, isError, error, refetch, isFetching } = useMetricsHistory(range, liveMode);
  const topConsumers = useTopConsumers();

  // Stream Live WebSocket (2s) com reconexão automática exponencial quando liveMode está ativo
  useEffect(() => {
    if (!liveMode) {
      setLiveConnected(false);
      setLivePoints([]);
      return;
    }

    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/api/metrics/stream`);

      ws.onopen = () => {
        if (!active) return;
        attempt = 0;
        setLiveConnected(true);
      };
      ws.onmessage = (ev) => {
        if (!active) return;
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            data?: HostMetricSnapshot;
            message?: string;
          };
          if (msg.type === 'snapshot' && msg.data) {
            setLivePoints((prev) => [...prev, msg.data!].slice(-120));
          } else if (msg.type === 'error') {
            setLiveConnected(false);
          }
        } catch {
          // noop
        }
      };
      const scheduleReconnect = (ev?: CloseEvent) => {
        if (!active) return;
        setLiveConnected(false);
        if (ev?.code === 1008) return; // limite de assinantes ou não autorizado — não reconectar em loop
        const delayMs = Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4));
        attempt += 1;
        if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
        reconnectTimer = window.setTimeout(connect, delayMs);
      };
      ws.onclose = scheduleReconnect;
      ws.onerror = () => {
        if (active) setLiveConnected(false);
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      }
    };
  }, [liveMode]);

  const effectivePoints = useMemo(() => {
    const base = data?.points ?? [];
    if (!liveMode || livePoints.length === 0) return base;
    const lastBaseTs = base.length > 0 ? Date.parse(base[base.length - 1]!.ts) : 0;
    const newer = livePoints.filter((p) => Date.parse(p.ts) > lastBaseTs);
    return [...base, ...newer].slice(-180);
  }, [data?.points, liveMode, livePoints]);

  const latestSnapshot = effectivePoints.length > 0 ? effectivePoints[effectivePoints.length - 1] : null;

  const chartData = useMemo(() => {
    return effectivePoints.map((p) => {
      const swapPercent =
        p.memory.swapTotalBytes > 0
          ? Number(((p.memory.swapUsedBytes / p.memory.swapTotalBytes) * 100).toFixed(1))
          : 0;
      return {
        time: formatAxisTime(p.ts, range, liveMode),
        fullTime: new Date(p.ts).toLocaleString('pt-BR'),
        cpuTotal: p.cpu.totalPercent,
        cpuUser: p.cpu.userPercent,
        cpuSys: p.cpu.systemPercent,
        cpuIo: p.cpu.iowaitPercent,
        memPercent: p.memory.usedPercent,
        swapPercent,
        memUsedGb: Number((p.memory.usedBytes / 1024 ** 3).toFixed(2)),
        memCacheGb: Number((p.memory.cachedBytes / 1024 ** 3).toFixed(2)),
        memShmemGb: Number((p.memory.shmemBytes / 1024 ** 3).toFixed(2)),
        diskPercent: p.disk.usedPercent,
        diskReadBps: p.diskIo?.readBytesPerSec ?? 0,
        diskWriteBps: p.diskIo?.writeBytesPerSec ?? 0,
        diskReadIops: p.diskIo?.readIops ?? 0,
        diskWriteIops: p.diskIo?.writeIops ?? 0,
        diskBusy: p.diskIo?.ioBusyPercent ?? 0,
        rxBytes: p.network.rxBytesPerSec,
        txBytes: p.network.txBytesPerSec,
        load1: p.load.load1,
        load5: p.load.load5,
        load15: p.load.load15,
      };
    });
  }, [effectivePoints, range, liveMode]);

  const tooltipStyle = {
    backgroundColor: 'var(--popover)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    fontSize: '12px',
    color: 'var(--popover-foreground)',
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-card p-1">
            {RANGES.map((item) => (
              <Button
                key={item.value}
                size="sm"
                variant={range === item.value ? 'default' : 'ghost'}
                className="h-7 px-2.5 font-mono text-xs"
                onClick={() => setRange(item.value)}
              >
                {item.label}
              </Button>
            ))}
          </div>

          <label className="flex cursor-pointer items-center gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-xs">
            <Switch checked={liveMode} onCheckedChange={setLiveMode} />
            <Radio className={`h-3.5 w-3.5 ${liveConnected ? 'animate-pulse text-emerald-500' : 'text-muted-foreground'}`} />
            <span className="font-mono">Live WS (2s)</span>
          </label>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {liveMode && liveConnected && (
            <Badge variant="success" className="font-mono text-[10px]">
              STREAM ATIVO
            </Badge>
          )}
          <Badge variant={data?.source === 'mongodb' ? 'success' : 'secondary'} className="font-mono">
            {data?.source === 'mongodb' ? 'MongoDB Atlas' : 'Ring Memória'}
          </Badge>
          <span className="font-mono tabular-nums">{chartData.length} amostras</span>
        </div>
      </div>

      {/* CPU por núcleo (vCPUs ao vivo) */}
      {latestSnapshot && latestSnapshot.cpu.perCorePercent.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm">CPU por Núcleo ({latestSnapshot.cpu.cores} vCPUs)</CardTitle>
              <span className="font-mono text-xs text-muted-foreground">
                Total: {latestSnapshot.cpu.totalPercent.toFixed(1)}% · IO Wait: {latestSnapshot.cpu.iowaitPercent.toFixed(1)}%
              </span>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {latestSnapshot.cpu.perCorePercent.map((pct, idx) => (
                <div key={idx} className="space-y-1 rounded-md border bg-muted/20 p-2.5 font-mono text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">vCPU {idx}</span>
                    <span className="font-semibold tabular-nums">{pct.toFixed(1)}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full transition-all ${
                        pct >= 85 ? 'bg-rose-500' : pct >= 60 ? 'bg-amber-500' : 'bg-sky-500'
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : isError ? (
        <QueryErrorCard
          error={error}
          title="Erro ao carregar histórico de telemetria"
          onRetry={() => void refetch()}
          isRetrying={isFetching}
        />
      ) : chartData.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Coletando primeiras amostras de telemetria — aguarde alguns segundos.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {/* CPU Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Processamento (CPU %)</CardTitle>
              <CardDescription>Total vs. System e I/O Wait</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={24} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit="%" />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    formatter={(val, name) => [
                      val == null || Number.isNaN(Number(val)) ? '—' : `${Number(val).toFixed(1)}%`,
                      String(name),
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="cpuTotal" name="Total" stroke="#38bdf8" fill="url(#cpuGrad)" strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="cpuSys" name="System" stroke="#f59e0b" fill="none" strokeWidth={1.5} isAnimationActive={false} />
                  <Area type="monotone" dataKey="cpuIo" name="IO Wait" stroke="#f43f5e" fill="none" strokeWidth={1.5} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* RAM + Swap Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Memória RAM & Swap (%)</CardTitle>
              <CardDescription>Consumo efetivo (sem cache recuperável) vs. uso de Swapfile</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#a855f7" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#a855f7" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={24} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit="%" />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    formatter={(val, name, item) => {
                      if (val == null || Number.isNaN(Number(val))) return ['—', String(name)];
                      if (name === 'RAM Usada') {
                        const p = item?.payload as { memUsedGb?: number; memShmemGb?: number } | undefined;
                        return [
                          `${Number(val).toFixed(1)}% (${p?.memUsedGb ?? 0} GB · shmem ${p?.memShmemGb ?? 0} GB)`,
                          'RAM Usada',
                        ];
                      }
                      return [`${Number(val).toFixed(1)}%`, String(name)];
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="memPercent" name="RAM Usada" stroke="#a855f7" fill="url(#memGrad)" strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="swapPercent" name="Swap" stroke="#f97316" fill="none" strokeWidth={1.5} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Disk I/O Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Disco I/O (Leitura & Escrita)</CardTitle>
              <CardDescription>Throughput de bloco em tempo real via /proc/diskstats</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="diskReadGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={24} />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    tickFormatter={(v) => formatBytes(Number(v), 0)}
                    width={58}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    formatter={(val, name, item) => {
                      if (val == null || Number.isNaN(Number(val))) return ['—', String(name)];
                      const p = item?.payload as { diskReadIops?: number; diskWriteIops?: number; diskBusy?: number } | undefined;
                      if (name === 'Leitura') {
                        return [`${formatBytesPerSec(Number(val))} (${p?.diskReadIops ?? 0} IOPS)`, 'Leitura'];
                      }
                      return [`${formatBytesPerSec(Number(val))} (${p?.diskWriteIops ?? 0} IOPS · busy ${p?.diskBusy ?? 0}%)`, 'Escrita'];
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="diskReadBps" name="Leitura" stroke="#06b6d4" fill="url(#diskReadGrad)" strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="diskWriteBps" name="Escrita" stroke="#ec4899" fill="none" strokeWidth={2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Disk Usage Historical Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Uso Histórico de Disco (/)</CardTitle>
              <CardDescription>Tendência de ocupação da partição raiz (alerta padrão em 85%)</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="diskPctGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#eab308" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#eab308" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={24} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit="%" />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    formatter={(val, name) => [
                      val == null || Number.isNaN(Number(val)) ? '—' : `${Number(val).toFixed(1)}%`,
                      String(name),
                    ]}
                  />
                  <ReferenceLine y={85} stroke="#f43f5e" strokeDasharray="4 4" />
                  <Area type="monotone" dataKey="diskPercent" name="Disco /" stroke="#eab308" fill="url(#diskPctGrad)" strokeWidth={2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Network Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Tráfego de Rede (RX / TX)</CardTitle>
              <CardDescription>Taxa agregada das interfaces externas da VM</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="rxGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={24} />
                  <YAxis
                    tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                    tickFormatter={(v) => formatBytes(Number(v), 0)}
                    width={58}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    formatter={(val, name) => [
                      val == null || Number.isNaN(Number(val)) ? '—' : formatBytesPerSec(Number(val)),
                      String(name),
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area type="monotone" dataKey="rxBytes" name="Download (RX)" stroke="#10b981" fill="url(#rxGrad)" strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="txBytes" name="Upload (TX)" stroke="#3b82f6" fill="none" strokeWidth={2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* Load Average Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Load Average (1m · 5m · 15m)</CardTitle>
              <CardDescription>Linha tracejada indica o limiar 1.20 do Oracle Keep-Alive</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height={236} minWidth={0}>
                <LineChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} minTickGap={24} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    formatter={(val, name) => [
                      val == null || Number.isNaN(Number(val)) ? '—' : Number(val).toFixed(2),
                      String(name),
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <ReferenceLine y={1.2} stroke="#f59e0b" strokeDasharray="4 4" />
                  <Line type="monotone" dataKey="load1" name="1 min" stroke="#f97316" dot={false} strokeWidth={2} isAnimationActive={false} />
                  <Line type="monotone" dataKey="load5" name="5 min" stroke="#38bdf8" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                  <Line type="monotone" dataKey="load15" name="15 min" stroke="#a1a1aa" dot={false} strokeWidth={1.5} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Top Consumidores (Host Processos + K8s Pods) */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Top Processos (CPU / RAM)</CardTitle>
            <CardDescription>Atualizado a cada 10 segundos</CardDescription>
          </CardHeader>
          <CardContent>
            {topConsumers.isError ? (
              <QueryErrorCard
                error={topConsumers.error}
                title="Erro ao consultar top processos"
                onRetry={() => void topConsumers.refetch()}
                isRetrying={topConsumers.isFetching}
              />
            ) : topConsumers.isLoading ? (
              <Skeleton className="h-44 w-full" />
            ) : !topConsumers.data?.processes.length ? (
              <p className="py-6 text-center text-xs text-muted-foreground">Sem processos listados.</p>
            ) : (
              <div className="space-y-1.5 font-mono text-xs tabular-nums">
                {topConsumers.data.processes.slice(0, 8).map((p) => (
                  <div key={p.pid} className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 text-muted-foreground">#{p.pid}</span>
                      <span className="min-w-0 truncate font-semibold" title={p.command}>
                        {p.command.slice(0, 48)}
                      </span>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="text-sky-600 dark:text-sky-400">{p.cpuPercent.toFixed(1)}%</span> ·{' '}
                      <span>{formatBytes(p.rssBytes)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Top Pods K3s (Metrics Server)</CardTitle>
            <CardDescription>Ordenado por consumo de memória e CPU</CardDescription>
          </CardHeader>
          <CardContent>
            {topConsumers.isError ? (
              <QueryErrorCard
                error={topConsumers.error}
                title="Erro ao consultar métricas de pods K3s"
                onRetry={() => void topConsumers.refetch()}
                isRetrying={topConsumers.isFetching}
              />
            ) : topConsumers.isLoading ? (
              <Skeleton className="h-44 w-full" />
            ) : !topConsumers.data?.pods.length ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Nenhum pod K3s reportando métricas neste ambiente.
              </p>
            ) : (
              <div className="space-y-1.5 font-mono text-xs tabular-nums">
                {topConsumers.data.pods.slice(0, 8).map((pod) => (
                  <div
                    key={`${pod.namespace}-${pod.name}`}
                    className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5"
                  >
                    <div className="flex min-w-0 items-center">
                      <span className="shrink-0 text-muted-foreground">{pod.namespace}/</span>
                      <span className="min-w-0 truncate font-semibold" title={pod.name}>
                        {pod.name}
                      </span>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="text-sky-600 dark:text-sky-400">{pod.cpuUsage ?? '—'}</span> ·{' '}
                      <span>{pod.memUsage ?? '—'}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
