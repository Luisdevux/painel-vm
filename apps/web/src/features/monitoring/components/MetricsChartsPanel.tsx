import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { MetricsRange } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatBytes, formatBytesPerSec } from '@/core/utils/format';
import { useMetricsHistory } from '../hooks/use-monitoring';

const RANGES: Array<{ value: MetricsRange; label: string }> = [
  { value: '15m', label: '15m' },
  { value: '1h', label: '1h' },
  { value: '6h', label: '6h' },
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

function formatAxisTime(iso: string, range: MetricsRange): string {
  const d = new Date(iso);
  if (range === '7d' || range === '30d') {
    return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function MetricsChartsPanel() {
  const [range, setRange] = useState<MetricsRange>('1h');
  const { data, isLoading, isError } = useMetricsHistory(range);

  const chartData = useMemo(() => {
    return (data?.points ?? []).map((p) => ({
      time: formatAxisTime(p.ts, range),
      fullTime: new Date(p.ts).toLocaleString('pt-BR'),
      cpuTotal: p.cpu.totalPercent,
      cpuUser: p.cpu.userPercent,
      cpuSys: p.cpu.systemPercent,
      cpuIo: p.cpu.iowaitPercent,
      memPercent: p.memory.usedPercent,
      memUsedGb: Number((p.memory.usedBytes / 1024 ** 3).toFixed(2)),
      memCacheGb: Number((p.memory.cachedBytes / 1024 ** 3).toFixed(2)),
      memShmemGb: Number((p.memory.shmemBytes / 1024 ** 3).toFixed(2)),
      rxBytes: p.network.rxBytesPerSec,
      txBytes: p.network.txBytesPerSec,
      load1: p.load.load1,
      load5: p.load.load5,
      load15: p.load.load15,
    }));
  }, [data?.points, range]);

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
        <div className="flex items-center gap-1 rounded-lg border bg-card p-1">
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

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Badge variant={data?.source === 'mongodb' ? 'success' : 'secondary'} className="font-mono">
            {data?.source === 'mongodb' ? 'MongoDB Atlas' : 'Ring Memória'}
          </Badge>
          <span className="font-mono tabular-nums">{chartData.length} amostras</span>
        </div>
      </div>

      {isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : isError ? (
        <Card className="border-destructive/30">
          <CardContent className="py-12 text-center text-sm text-destructive">
            Não foi possível carregar o histórico de telemetria. Tente novamente em instantes.
          </CardContent>
        </Card>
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
              <CardDescription>Total vs. User, System e I/O Wait</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height="100%">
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
                  <Area type="monotone" dataKey="cpuTotal" name="Total" stroke="#38bdf8" fill="url(#cpuGrad)" strokeWidth={2} isAnimationActive={false} />
                  <Area type="monotone" dataKey="cpuSys" name="System" stroke="#f59e0b" fill="none" strokeWidth={1.5} isAnimationActive={false} />
                  <Area type="monotone" dataKey="cpuIo" name="IO Wait" stroke="#f43f5e" fill="none" strokeWidth={1.5} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          {/* RAM Chart */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Memória RAM (%)</CardTitle>
              <CardDescription>Consumo efetivo (exclui buffers/cache recuperável)</CardDescription>
            </CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height="100%">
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
                      return [`${val}`, String(name)];
                    }}
                  />
                  <Area type="monotone" dataKey="memPercent" name="RAM Usada" stroke="#a855f7" fill="url(#memGrad)" strokeWidth={2} isAnimationActive={false} />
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
              <ResponsiveContainer width="100%" height="100%">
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
              <ResponsiveContainer width="100%" height="100%">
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
    </div>
  );
}
