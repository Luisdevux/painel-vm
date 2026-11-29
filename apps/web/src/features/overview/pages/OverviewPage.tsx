import {
  Activity,
  Cpu,
  Database,
  HardDrive,
  KeyRound,
  Layers,
  MemoryStick,
  Network,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/core/utils/cn';
import { formatBytes, formatBytesPerSec, formatUptime } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { useLatestMetrics, useSystemStatus } from '../hooks/use-overview';

function MeterBar({ percent, tone = 'default' }: { percent: number; tone?: 'default' | 'auto' }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const color =
    tone === 'auto'
      ? clamped >= 85
        ? 'bg-rose-500'
        : clamped >= 65
          ? 'bg-amber-500'
          : 'bg-emerald-500'
      : 'bg-primary';
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className={cn('h-full rounded-full transition-all duration-500', color)} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function OverviewPage() {
  const { data: session } = useAuthSession();
  const { data: status, isLoading: statusLoading } = useSystemStatus();
  const { data: metrics, isLoading: metricsLoading } = useLatestMetrics();
  const { requestSudo } = useSudo();

  const mongo = status?.services.mongodb;

  return (
    <div>
      <PageHeader
        title="Visão Geral da VM"
        description="Telemetria em tempo real, saúde do ecossistema e segurança do host Oracle ARM64."
        actions={
          <div className="flex items-center gap-2">
            {session && !session.pinConfigured && (
              <Button size="sm" variant="default" onClick={() => void requestSudo()}>
                <KeyRound className="h-3.5 w-3.5" />
                Configurar PIN de Segurança
              </Button>
            )}
            <Button size="sm" variant="outline" asChild>
              <Link to="/monitoring">Gráficos & Saúde</Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link to="/settings">Configurações</Link>
            </Button>
          </div>
        }
      />

      {/* Métricas Principais */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              CPU do Host
            </CardTitle>
            <Cpu className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-3">
            {metricsLoading || !metrics ? (
              <Skeleton className="h-14 w-full" />
            ) : (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-3xl font-bold tabular-nums">
                    {metrics.cpu.totalPercent.toFixed(1)}%
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {metrics.cpu.cores} cores
                  </span>
                </div>
                <MeterBar percent={metrics.cpu.totalPercent} tone="auto" />
                <div className="flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                  <span>usr {metrics.cpu.userPercent}%</span>
                  <span>sys {metrics.cpu.systemPercent}%</span>
                  <span>io {metrics.cpu.iowaitPercent}%</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Memória RAM
            </CardTitle>
            <MemoryStick className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-3">
            {metricsLoading || !metrics ? (
              <Skeleton className="h-14 w-full" />
            ) : (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-3xl font-bold tabular-nums">
                    {metrics.memory.usedPercent.toFixed(1)}%
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatBytes(metrics.memory.usedBytes)} / {formatBytes(metrics.memory.totalBytes)}
                  </span>
                </div>
                <MeterBar percent={metrics.memory.usedPercent} tone="auto" />
                <div className="flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                  <span>cache {formatBytes(metrics.memory.cachedBytes)}</span>
                  <span>shmem {formatBytes(metrics.memory.shmemBytes)}</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Armazenamento (/)
            </CardTitle>
            <HardDrive className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-3">
            {metricsLoading || !metrics ? (
              <Skeleton className="h-14 w-full" />
            ) : (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-3xl font-bold tabular-nums">
                    {metrics.disk.totalBytes > 0 ? `${metrics.disk.usedPercent.toFixed(1)}%` : '—'}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {metrics.disk.totalBytes > 0
                      ? `${formatBytes(metrics.disk.usedBytes)} / ${formatBytes(metrics.disk.totalBytes)}`
                      : 'Linux /proc'}
                  </span>
                </div>
                <MeterBar percent={metrics.disk.usedPercent} tone="auto" />
                <div className="flex justify-between font-mono text-[11px] text-muted-foreground tabular-nums">
                  <span>livre {formatBytes(metrics.disk.availableBytes)}</span>
                  <span>swap {formatBytes(metrics.memory.swapUsedBytes)}</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Rede & Load Avg
            </CardTitle>
            <Network className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="space-y-3">
            {metricsLoading || !metrics ? (
              <Skeleton className="h-14 w-full" />
            ) : (
              <>
                <div className="font-mono text-xl font-bold tabular-nums">
                  {metrics.load.load1.toFixed(2)}{' '}
                  <span className="text-sm font-normal text-muted-foreground">
                    · {metrics.load.load5.toFixed(2)} · {metrics.load.load15.toFixed(2)}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-xs tabular-nums">
                  <div className="rounded-md border bg-muted/40 px-2 py-1">
                    <span className="text-[10px] text-muted-foreground">RX</span>
                    <div>{formatBytesPerSec(metrics.network.rxBytesPerSec)}</div>
                  </div>
                  <div className="rounded-md border bg-muted/40 px-2 py-1">
                    <span className="text-[10px] text-muted-foreground">TX</span>
                    <div>{formatBytesPerSec(metrics.network.txBytesPerSec)}</div>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Saúde do Ecossistema & Núcleos */}
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-4 w-4" />
              Status dos Serviços & Infraestrutura
            </CardTitle>
            <CardDescription>
              Camada base do painel nativo — pronto para operar independente do K3s.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {statusLoading || !status ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <Database className="h-3.5 w-3.5" /> MongoDB Atlas (Mongoose)
                    </span>
                    <Badge
                      variant={
                        mongo?.status === 'connected'
                          ? 'success'
                          : mongo?.status === 'connecting'
                            ? 'warning'
                            : 'destructive'
                      }
                    >
                      {mongo?.status ?? 'disabled'}
                    </Badge>
                  </div>
                  <p className="mt-2 font-mono text-xs text-muted-foreground">
                    Banco: <strong className="text-foreground">{mongo?.database ?? '—'}</strong>
                  </p>
                  {mongo?.lastError && (
                    <p className="mt-1 truncate text-[11px] text-rose-400" title={mongo.lastError}>
                      {mongo.lastError}
                    </p>
                  )}
                </div>

                <div className="rounded-lg border p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <ShieldCheck className="h-3.5 w-3.5" /> Cloudflare Access SSO
                    </span>
                    <Badge variant={status.services.cloudflareAccess.enabled ? 'success' : 'warning'}>
                      {status.services.cloudflareAccess.enabled ? 'JWT RS256' : 'Modo Dev'}
                    </Badge>
                  </div>
                  <p className="mt-2 truncate font-mono text-xs text-muted-foreground">
                    {status.services.cloudflareAccess.teamDomain}
                  </p>
                </div>

                <div className="rounded-lg border p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <Layers className="h-3.5 w-3.5" /> Cluster Kubernetes (K3s)
                    </span>
                    <Badge variant={status.services.k3s.kubeconfigPresent ? 'success' : 'secondary'}>
                      {status.services.k3s.kubeconfigPresent ? 'kubeconfig OK' : 'Sem kubeconfig'}
                    </Badge>
                  </div>
                  <p className="mt-2 font-mono text-xs text-muted-foreground">
                    Host: <strong className="text-foreground">{status.hostname}</strong> ({status.arch}) · Up{' '}
                    {formatUptime(status.uptimeSeconds)}
                  </p>
                </div>

                <div className="rounded-lg border p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <Shield className="h-3.5 w-3.5" /> Oracle Keep-Alive
                    </span>
                    <Badge variant={metrics?.keepalive.active ? 'success' : 'secondary'}>
                      {metrics?.keepalive.active ? 'Ativo' : 'Inativo'}
                    </Badge>
                  </div>
                  <p className="mt-2 font-mono text-xs text-muted-foreground">
                    RAM reservada:{' '}
                    <strong className="text-foreground">
                      {((metrics?.keepalive.ramReservedMb ?? 0) / 1024).toFixed(1)} GB
                    </strong>{' '}
                    · Burn: {metrics?.keepalive.cpuBurnActive ? 'ativo' : 'suspenso'}
                  </p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">CPU por Núcleo</CardTitle>
            <CardDescription>Distribuição instantânea de carga por core.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {!metrics ? (
              <Skeleton className="h-28 w-full" />
            ) : (
              metrics.cpu.perCorePercent.slice(0, 8).map((pct, idx) => (
                <div key={idx} className="space-y-1">
                  <div className="flex justify-between font-mono text-xs tabular-nums">
                    <span className="text-muted-foreground">Core #{idx}</span>
                    <span>{pct.toFixed(1)}%</span>
                  </div>
                  <MeterBar percent={pct} tone="auto" />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
