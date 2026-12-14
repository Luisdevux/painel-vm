import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArchiveRestore,
  Bell,
  Box,
  Coins,
  Cpu,
  Database,
  HardDrive,
  KeyRound,
  Layers,
  MemoryStick,
  Network,
  Package,
  Shield,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { InfoTip } from '@/components/ui/info-tip';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { formatBytes, formatBytesPerSec, formatUptime, formatUptimeDetailed } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { backupsApi } from '@/features/backups/api/backups.api';
import { hostApi } from '@/features/host/api/host.api';
import { k8sApi } from '@/features/kubernetes/api/k8s.api';
import { useAlertsOverview } from '@/features/monitoring/hooks/use-monitoring';
import { formatOciCurrency, ociApi } from '@/features/oci/api/oci.api';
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
  const {
    data: status,
    isLoading: statusLoading,
    isError: statusIsError,
    error: statusError,
    refetch: refetchStatus,
    isFetching: statusFetching,
  } = useSystemStatus();
  const {
    data: metrics,
    isLoading: metricsLoading,
    isError: metricsIsError,
    error: metricsError,
    refetch: refetchMetrics,
    isFetching: metricsFetching,
  } = useLatestMetrics();
  const { requestSudo } = useSudo();

  // Queries leves e cacheadas para o resumo de Saúde Rápida
  const alertsQuery = useAlertsOverview();
  const k8sQuery = useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
    staleTime: 30_000,
  });
  const packagesQuery = useQuery({
    queryKey: queryKeys.host.packages,
    queryFn: hostApi.getPackages,
    staleTime: 60_000,
  });
  const backupsQuery = useQuery({
    queryKey: queryKeys.backups.overview,
    queryFn: backupsApi.getOverview,
    staleTime: 60_000,
  });
  const ociSummaryQuery = useQuery({
    queryKey: queryKeys.oci.summary,
    queryFn: ociApi.getSummary,
    staleTime: 300_000,
  });

  const mongo = status?.services.mongodb;
  const firingCount = alertsQuery.data?.activeFiringCount ?? 0;
  const k8sSummary = k8sQuery.data?.connected ? k8sQuery.data.summary : null;
  const securityUpdates = packagesQuery.data?.securityCount ?? 0;
  const upgradableCount = packagesQuery.data?.upgradableCount ?? 0;
  const lastBackupRun = backupsQuery.data?.runs[0] ?? null;
  const ociSummary = ociSummaryQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Visão Geral da VM"
        description={
          status
            ? `${status.hostname} · ${formatUptimeDetailed(status.uptimeSeconds)}`
            : 'Telemetria em tempo real, saúde do ecossistema e segurança do host Linux.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {session && !session.pinConfigured && (
              <Button size="sm" variant="default" onClick={() => void requestSudo()}>
                <KeyRound className="h-3.5 w-3.5" />
                Configurar PIN de Segurança
              </Button>
            )}
            <Button size="sm" variant={session && !session.pinConfigured ? 'outline' : 'default'} asChild>
              <Link to="/deploy">
                <Store className="h-3.5 w-3.5" />
                Subir Aplicativo
              </Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link to="/monitoring">Gráficos &amp; Saúde</Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link to="/settings">Configurações</Link>
            </Button>
          </div>
        }
      />

      {metricsIsError && (
        <QueryErrorCard
          error={metricsError}
          title="Erro ao coletar telemetria da VM"
          onRetry={() => void refetchMetrics()}
          isRetrying={metricsFetching}
        />
      )}

      {/* Saúde Rápida (Actionable Strip) */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to="/monitoring?tab=alerts"
          className="flex items-center justify-between rounded-xl border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Bell className="h-3.5 w-3.5" /> Alertas Ativos
            </div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums">
              {alertsQuery.isLoading || alertsQuery.isError ? '—' : firingCount}
            </div>
          </div>
          <Badge
            variant={
              alertsQuery.isError
                ? 'secondary'
                : firingCount > 0
                  ? 'destructive'
                  : 'success'
            }
          >
            {alertsQuery.isError ? 'Erro' : firingCount > 0 ? 'Atenção' : 'Normal'}
          </Badge>
        </Link>

        <Link
          to="/k8s/workloads"
          className="flex items-center justify-between rounded-xl border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Box className="h-3.5 w-3.5" /> Pods K3s
            </div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums">
              {k8sQuery.isError ? '—' : k8sSummary ? `${k8sSummary.runningPods}/${k8sSummary.totalPods}` : '—'}
            </div>
          </div>
          <Badge
            variant={
              k8sQuery.isError || !k8sSummary
                ? 'secondary'
                : k8sSummary.failedPods > 0
                  ? 'destructive'
                  : 'success'
            }
          >
            {k8sQuery.isError
              ? 'Erro'
              : !k8sSummary
                ? 'Offline'
                : k8sSummary.failedPods > 0
                  ? `${k8sSummary.failedPods} falha(s)`
                  : 'Saudável'}
          </Badge>
        </Link>

        <Link
          to="/host/packages"
          className="flex items-center justify-between rounded-xl border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <Package className="h-3.5 w-3.5" /> Pacotes APT
            </div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums">
              {packagesQuery.isLoading || packagesQuery.isError ? '—' : `${upgradableCount} pend.`}
            </div>
          </div>
          <Badge variant={packagesQuery.isError ? 'secondary' : securityUpdates > 0 ? 'warning' : 'secondary'}>
            {packagesQuery.isError ? 'Erro' : securityUpdates > 0 ? `${securityUpdates} seg.` : 'Em dia'}
          </Badge>
        </Link>

        <Link
          to="/backups"
          className="flex items-center justify-between rounded-xl border bg-card p-3.5 transition-colors hover:border-primary/40 hover:bg-accent/30"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <ArchiveRestore className="h-3.5 w-3.5" /> Backups S3/R2
            </div>
            <div className="mt-1 truncate font-mono text-sm font-semibold">
              {backupsQuery.isLoading
                ? '—'
                : backupsQuery.isError
                  ? 'Indisponível'
                  : lastBackupRun
                    ? lastBackupRun.policyName
                    : backupsQuery.data?.s3.configured
                      ? 'Sem execuções'
                      : 'Não configurado'}
            </div>
          </div>
          <Badge
            variant={
              backupsQuery.isError
                ? 'secondary'
                : lastBackupRun?.status === 'success'
                  ? 'success'
                  : lastBackupRun?.status === 'error'
                    ? 'destructive'
                    : 'secondary'
            }
          >
            {backupsQuery.isError
              ? 'Erro'
              : lastBackupRun
                ? lastBackupRun.status === 'success'
                  ? 'Sucesso'
                  : lastBackupRun.status === 'error'
                    ? 'Erro'
                    : 'Rodando'
                : backupsQuery.data?.s3.configured
                  ? 'Pronto'
                  : 'Config'}
          </Badge>
        </Link>
      </div>

      {/* Banner discreto Oracle Cloud & Custos (exibido apenas quando OCI está integrado) */}
      {ociSummary?.configured && (
        <Link
          to="/oracle"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-xs transition-colors hover:border-primary/40 hover:bg-accent/30"
        >
          <div className="flex min-w-0 items-center gap-3">
            <Coins className="h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0">
              <div className="font-medium text-foreground">
                Oracle Cloud ({ociSummary.tenancyName || ociSummary.region || 'OCI'}) — Mês Atual
              </div>
              <div className="truncate font-mono text-[11px] text-muted-foreground">
                {ociSummary.error
                  ? ociSummary.error
                  : `Projeção do mês: ${formatOciCurrency(ociSummary.projectedMonthCost, ociSummary.currency)}${ociSummary.topService ? ` · Maior uso: ${ociSummary.topService}` : ''}`}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-mono text-sm font-bold tabular-nums">
              {ociSummary.error ? '—' : formatOciCurrency(ociSummary.currentMonthCost, ociSummary.currency)}
            </span>
            <Badge
              variant={
                ociSummary.error
                  ? 'destructive'
                  : ociSummary.isAlwaysFreeZero
                    ? 'success'
                    : 'warning'
              }
            >
              {ociSummary.error
                ? 'Erro OCI'
                : ociSummary.isAlwaysFreeZero
                  ? 'Always Free'
                  : 'Cobrança PAYG'}
            </Badge>
          </div>
        </Link>
      )}

      {/* Métricas Principais */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              CPU do Host
              <InfoTip text="usr = processos de usuário; sys = kernel Linux; io = tempo aguardando disco/I/O." />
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
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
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
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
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
            <CardTitle className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Rede & Load Avg
              <InfoTip text="Load Average mostra a média de processos na fila de CPU nos últimos 1, 5 e 15 minutos. Valores acima do número de cores indicam saturação." />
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
      <div className="grid items-start gap-4 lg:grid-cols-3">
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
            {statusIsError ? (
              <QueryErrorCard
                error={statusError}
                title="Erro ao consultar status dos serviços"
                onRetry={() => void refetchStatus()}
                isRetrying={statusFetching}
              />
            ) : statusLoading || !status ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                      <Database className="h-3.5 w-3.5" /> MongoDB (Mongoose)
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
                      <ShieldCheck className="h-3.5 w-3.5" />{' '}
                      {status.authMode === 'local' ? 'Autenticação Local' : 'Cloudflare Access SSO'}
                    </span>
                    <Badge
                      variant={
                        status.authMode === 'cloudflare'
                          ? 'success'
                          : status.authMode === 'local'
                            ? 'secondary'
                            : 'warning'
                      }
                    >
                      {status.authMode === 'cloudflare'
                        ? 'JWT RS256'
                        : status.authMode === 'local'
                          ? 'Cookie Local'
                          : 'Modo Dev'}
                    </Badge>
                  </div>
                  <p className="mt-2 truncate font-mono text-xs text-muted-foreground">
                    {status.authMode === 'cloudflare'
                      ? status.services.cloudflareAccess.teamDomain || 'Cloudflare Zero Trust'
                      : status.authMode === 'local'
                        ? 'scrypt + HMAC-SHA256 HttpOnly'
                        : 'DEV_AUTH_BYPASS'}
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
                      <InfoTip text="Mantém uso mínimo de CPU/RAM na instância Always Free ARM64 da Oracle Cloud para evitar reclamação automática por ociosidade." />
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
