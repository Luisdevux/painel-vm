import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Moon,
  RefreshCw,
  ServerOff,
  Sun,
  Wrench,
} from 'lucide-react';
import type { PublicStatusPageResponse, PublicStatusService } from '@vmcontrol/shared';
import { useTheme } from '@/app/providers/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/core/utils/cn';
import { formatDateTime } from '@/core/utils/format';

async function fetchPublicStatus(): Promise<PublicStatusPageResponse> {
  const res = await fetch('/api/public/status', {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Falha ao consultar status (${res.status})`);
  }
  return (await res.json()) as PublicStatusPageResponse;
}

function ServiceStatusBadge({ status }: { status: PublicStatusService['status'] }) {
  if (status === 'operational') {
    return (
      <Badge variant="success" className="gap-1.5 font-medium">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        Operacional
      </Badge>
    );
  }
  if (status === 'degraded') {
    return (
      <Badge variant="warning" className="gap-1.5 font-medium">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        Lento
      </Badge>
    );
  }
  if (status === 'down') {
    return (
      <Badge variant="destructive" className="gap-1.5 font-medium">
        <span className="h-1.5 w-1.5 rounded-full bg-rose-500 dark:bg-rose-300" />
        Indisponível
      </Badge>
    );
  }
  return <Badge variant="secondary">Aguardando</Badge>;
}

export function PublicStatusPage() {
  const { theme, toggleTheme } = useTheme();
  const [countdown, setCountdown] = useState(60);
  const { data, isLoading, isError, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ['public', 'status'] as const,
    queryFn: fetchPublicStatus,
    refetchInterval: 60_000,
    retry: 1,
  });

  useEffect(() => {
    setCountdown(60);
    const id = window.setInterval(() => {
      setCountdown((prev) => (prev <= 1 ? 60 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [dataUpdatedAt]);

  useEffect(() => {
    if (data?.title) {
      document.title = data.title;
    }
  }, [data?.title]);

  const kpis = useMemo(() => {
    const svcs = data?.services ?? [];
    const avgPct = (vals: Array<number | null>) => {
      const nums = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (!nums.length) return '—';
      return `${(nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2).replace(/\.00$/, '')}%`;
    };
    const lats = svcs
      .map((s) => s.latencyMs)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return {
      avg24h: avgPct(svcs.map((s) => s.uptime24hPercent)),
      avg7d: avgPct(svcs.map((s) => s.sla7dPercent)),
      avgLat: lats.length ? `${Math.round(lats.reduce((a, b) => a + b, 0) / lats.length)} ms` : '—',
    };
  }, [data?.services]);

  const bannerConfig = (() => {
    if (!data || data.overallStatus === 'unknown') {
      return {
        label: 'Coletando telemetria dos serviços',
        sub: 'Aguardando as primeiras verificações de disponibilidade.',
        icon: Activity,
        dotClass: 'bg-muted-foreground',
        borderClass: 'border-border bg-card',
        iconClass: 'text-muted-foreground border-border',
      };
    }
    if (data.overallStatus === 'operational') {
      return {
        label: 'Todos os sistemas operacionais',
        sub: 'Nenhuma anomalia detectada nos serviços monitorados.',
        icon: CheckCircle2,
        dotClass: 'bg-emerald-500 ring-4 ring-emerald-500/20',
        borderClass: 'border-emerald-500/30 bg-gradient-to-b from-emerald-500/10 to-card',
        iconClass: 'text-emerald-500 border-emerald-500/30',
      };
    }
    if (data.overallStatus === 'degraded') {
      return {
        label: 'Desempenho degradado detectado',
        sub: 'Um ou mais serviços estão respondendo com latência elevada.',
        icon: AlertTriangle,
        dotClass: 'bg-amber-500 ring-4 ring-amber-500/20',
        borderClass: 'border-amber-500/30 bg-gradient-to-b from-amber-500/10 to-card',
        iconClass: 'text-amber-500 border-amber-500/30',
      };
    }
    return {
      label: 'Interrupção parcial ou total em andamento',
      sub: 'Um ou mais serviços monitorados estão fora do ar no momento.',
      icon: ServerOff,
      dotClass: 'bg-rose-500 ring-4 ring-rose-500/20',
      borderClass: 'border-rose-500/35 bg-gradient-to-b from-rose-500/10 to-card',
      iconClass: 'text-rose-500 border-rose-500/30',
    };
  })();

  const BannerIcon = bannerConfig.icon;

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-background text-foreground">
      <header className="sticky top-0 z-10 border-b bg-card/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', bannerConfig.dotClass)} />
            <div className="min-w-0">
              <h1 className="break-words text-base font-semibold tracking-tight sm:text-lg">
                {data?.title ?? 'Status dos Serviços'}
              </h1>
              <p className="mt-0.5 break-words text-xs text-muted-foreground">
                {data?.subtitle ?? 'Monitoramento contínuo de disponibilidade e latência.'}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <span className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2.5 py-1 font-mono text-[11px] text-muted-foreground">
              <Clock className="h-3 w-3" /> {countdown}s
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="icon"
                variant="outline"
                className="h-8 w-8"
                onClick={toggleTheme}
                title="Alternar tema claro/escuro"
                aria-label="Alternar tema"
              >
                {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={isFetching}
                onClick={() => void refetch()}
              >
                <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
                Atualizar
              </Button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-20 w-full rounded-xl" />
            <div className="grid grid-cols-3 gap-2.5">
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
            <Skeleton className="h-32 w-full rounded-xl" />
          </div>
        ) : isError ? (
          <Card className="border-rose-500/30">
            <CardHeader>
              <CardTitle className="text-base text-rose-500">
                Não foi possível consultar o status no momento
              </CardTitle>
              <CardDescription>
                Verifique sua conexão ou tente atualizar em alguns segundos.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button size="sm" variant="outline" onClick={() => void refetch()}>
                <RefreshCw className="h-3.5 w-3.5" /> Tentar novamente
              </Button>
            </CardContent>
          </Card>
        ) : !data?.enabled ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Página de status desativada</CardTitle>
              <CardDescription>
                A Status Page pública ainda não foi habilitada pelo administrador deste servidor.
              </CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <>
            <section
              className={cn(
                'flex flex-col gap-3 rounded-xl border px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5',
                bannerConfig.borderClass,
              )}
            >
              <div className="flex items-center gap-3.5">
                <div
                  className={cn(
                    'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-card',
                    bannerConfig.iconClass,
                  )}
                >
                  <BannerIcon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold sm:text-base">{bannerConfig.label}</p>
                  <p className="text-xs text-muted-foreground">{bannerConfig.sub}</p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 border-t pt-2.5 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                <Badge variant="outline" className="rounded-full bg-card font-mono text-xs">
                  {data.services.filter((s) => s.status === 'operational').length}/
                  {data.services.length} online
                </Badge>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {formatDateTime(data.generatedAt)}
                </span>
              </div>
            </section>

            <section className="grid grid-cols-1 gap-2.5 min-[380px]:grid-cols-3 sm:gap-3">
              <div className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 min-[380px]:block sm:px-4 sm:py-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Uptime 24h
                </div>
                <div className="font-mono text-base font-semibold tabular-nums min-[380px]:mt-1 sm:text-lg">
                  {kpis.avg24h}
                </div>
              </div>
              <div className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 min-[380px]:block sm:px-4 sm:py-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  SLA 7 dias
                </div>
                <div className="font-mono text-base font-semibold tabular-nums min-[380px]:mt-1 sm:text-lg">
                  {kpis.avg7d}
                </div>
              </div>
              <div className="flex items-center justify-between rounded-xl border bg-card px-3.5 py-2.5 min-[380px]:block sm:px-4 sm:py-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Latência média
                </div>
                <div className="font-mono text-base font-semibold tabular-nums min-[380px]:mt-1 sm:text-lg">
                  {kpis.avgLat}
                </div>
              </div>
            </section>

            {data.activeMaintenance && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 sm:text-sm">
                <Wrench className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 break-words">
                  <span className="font-semibold">Manutenção programada em andamento</span> —{' '}
                  {data.activeMaintenance.reason}{' '}
                  <span className="font-mono text-[11px] opacity-85">
                    (previsão até {formatDateTime(data.activeMaintenance.endsAt)})
                  </span>
                </div>
              </div>
            )}

            {data.customMessage && (
              <div className="flex items-start gap-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-900 dark:text-sky-200 sm:text-sm">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{data.customMessage}</span>
              </div>
            )}

            <section className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-sm font-semibold tracking-tight">Serviços Monitorados</h2>
                <span className="text-[11px] text-muted-foreground">Últimas 30 verificações</span>
              </div>

              {data.services.length === 0 ? (
                <Card>
                  <CardContent className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum serviço marcado como público até o momento.
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-3">
                  {data.services.map((svc) => (
                    <Card key={svc.id} className="transition-colors hover:border-foreground/20">
                      <CardContent className="space-y-3.5 p-4 sm:p-5">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={cn(
                                  'h-2 w-2 shrink-0 rounded-full',
                                  svc.status === 'operational'
                                    ? 'bg-emerald-500'
                                    : svc.status === 'degraded'
                                      ? 'bg-amber-500'
                                      : svc.status === 'down'
                                        ? 'bg-rose-500'
                                        : 'bg-muted-foreground',
                                )}
                              />
                              <span className="break-words font-semibold">{svc.name}</span>
                              <ServiceStatusBadge status={svc.status} />
                            </div>
                            {svc.displayHost && (
                              <p className="mt-0.5 truncate pl-4 font-mono text-xs text-muted-foreground">
                                {svc.displayHost}
                              </p>
                            )}
                          </div>

                          <div className="grid grid-cols-3 gap-1.5 sm:flex sm:shrink-0 sm:gap-2">
                            <div className="rounded-lg border bg-muted/40 px-2.5 py-1.5 sm:min-w-[74px] sm:text-right">
                              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                Latência
                              </div>
                              <div className="font-mono text-xs font-semibold tabular-nums">
                                {svc.latencyMs != null ? `${svc.latencyMs} ms` : '—'}
                              </div>
                            </div>
                            <div className="rounded-lg border bg-muted/40 px-2.5 py-1.5 sm:min-w-[74px] sm:text-right">
                              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                24h
                              </div>
                              <div className="font-mono text-xs font-semibold tabular-nums">
                                {svc.uptime24hPercent != null ? `${svc.uptime24hPercent}%` : '—'}
                              </div>
                            </div>
                            <div className="rounded-lg border bg-muted/40 px-2.5 py-1.5 sm:min-w-[74px] sm:text-right">
                              <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                SLA 7d
                              </div>
                              <div className="font-mono text-xs font-semibold tabular-nums">
                                {svc.sla7dPercent != null ? `${svc.sla7dPercent}%` : '—'}
                              </div>
                            </div>
                          </div>
                        </div>

                        {svc.bars.length > 0 && (
                          <div className="space-y-1.5">
                            <div
                              className="flex items-center gap-[2px] sm:gap-[3px]"
                              aria-label={`Histórico de ${svc.name}`}
                            >
                              {svc.bars.map((bar, idx) => (
                                <div
                                  key={`${bar.ts}-${idx}`}
                                  title={`${formatDateTime(bar.ts)} · ${bar.ok ? 'Operacional' : 'Falha'} · ${bar.latencyMs}ms`}
                                  className={cn(
                                    'h-5 min-w-0 flex-1 rounded-[3px] transition-opacity hover:opacity-100 sm:h-6 sm:rounded-xs',
                                    bar.ok ? 'bg-emerald-500/85' : 'bg-rose-500/85',
                                  )}
                                />
                              ))}
                            </div>
                            <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                              <span className="font-mono">
                                {svc.bars[0]?.ts ? formatDateTime(svc.bars[0].ts) : 'Início'}
                              </span>
                              <span className="h-px flex-1 bg-border" />
                              <span>Agora</span>
                            </div>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {data.incidents.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="text-sm font-semibold tracking-tight">Eventos Recentes</h2>
                  <span className="text-[11px] text-muted-foreground">Últimas 24 horas</span>
                </div>
                <Card>
                  <CardContent className="divide-y p-0">
                    {data.incidents.map((inc, idx) => (
                      <div
                        key={`${inc.serviceName}-${inc.ts}-${idx}`}
                        className="flex flex-col gap-1 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                      >
                        <div className="flex min-w-0 items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
                          <div className="min-w-0 break-words">
                            <span className="font-medium">{inc.serviceName}</span>
                            <span className="mx-1.5 text-muted-foreground">·</span>
                            <span className="text-muted-foreground">{inc.summary}</span>
                          </div>
                        </div>
                        <span className="shrink-0 pl-3.5 font-mono text-[11px] text-muted-foreground sm:pl-0">
                          {formatDateTime(inc.ts)}
                        </span>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </section>
            )}
          </>
        )}
      </main>

      <footer className="border-t px-4 py-5 text-center text-[11px] text-muted-foreground sm:px-6">
        Monitoramento contínuo · Atualização automática a cada 60 segundos
      </footer>
    </div>
  );
}
