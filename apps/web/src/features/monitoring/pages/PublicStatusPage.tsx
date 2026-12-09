import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ServerOff,
  ShieldCheck,
} from 'lucide-react';
import type { PublicStatusPageResponse, PublicStatusService } from '@vmcontrol/shared';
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
      <Badge variant="success" className="gap-1 font-medium">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        Operacional
      </Badge>
    );
  }
  if (status === 'degraded') {
    return (
      <Badge variant="warning" className="gap-1 font-medium">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
        Lento
      </Badge>
    );
  }
  if (status === 'down') {
    return (
      <Badge variant="destructive" className="gap-1 font-medium">
        <span className="h-1.5 w-1.5 rounded-full bg-white" />
        Indisponível
      </Badge>
    );
  }
  return <Badge variant="secondary">Aguardando</Badge>;
}

export function PublicStatusPage() {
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

  const bannerConfig = (() => {
    if (!data || data.overallStatus === 'unknown') {
      return {
        label: 'Coletando telemetria dos serviços',
        icon: Activity,
        borderClass: 'border-border bg-card',
        iconClass: 'text-muted-foreground',
      };
    }
    if (data.overallStatus === 'operational') {
      return {
        label: 'Todos os serviços operacionais',
        icon: CheckCircle2,
        borderClass: 'border-emerald-500/30 bg-emerald-500/10',
        iconClass: 'text-emerald-500',
      };
    }
    if (data.overallStatus === 'degraded') {
      return {
        label: 'Desempenho degradado detectado',
        icon: AlertTriangle,
        borderClass: 'border-amber-500/30 bg-amber-500/10',
        iconClass: 'text-amber-500',
      };
    }
    return {
      label: 'Interrupção parcial ou total em andamento',
      icon: ServerOff,
      borderClass: 'border-rose-500/40 bg-rose-500/10',
      iconClass: 'text-rose-500',
    };
  })();

  const BannerIcon = bannerConfig.icon;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card/60">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-5 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-500" />
              <h1 className="truncate text-lg font-semibold tracking-tight sm:text-xl">
                {data?.title ?? 'Status dos Serviços'}
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              {data?.subtitle ?? 'Monitoramento contínuo de disponibilidade e latência.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1 font-mono text-[11px] text-muted-foreground sm:inline-flex">
              <Clock className="h-3 w-3" /> Atualiza em {countdown}s
            </span>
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
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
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
            <div
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-4',
                bannerConfig.borderClass,
              )}
            >
              <div className="flex items-center gap-3">
                <BannerIcon className={cn('h-6 w-6 shrink-0', bannerConfig.iconClass)} />
                <div>
                  <p className="text-sm font-semibold sm:text-base">{bannerConfig.label}</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    Última verificação: {formatDateTime(data.generatedAt)}
                  </p>
                </div>
              </div>
              <Badge variant="outline" className="font-mono text-xs">
                {data.services.filter((s) => s.status === 'operational').length}/
                {data.services.length} online
              </Badge>
            </div>

            {data.customMessage && (
              <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-900 dark:text-sky-200 sm:text-sm">
                {data.customMessage}
              </div>
            )}

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold tracking-tight">Serviços Monitorados</h2>
                <span className="text-[11px] text-muted-foreground">
                  Barras: últimas 30 verificações
                </span>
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
                    <Card key={svc.id}>
                      <CardContent className="space-y-3 p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold">{svc.name}</span>
                              <ServiceStatusBadge status={svc.status} />
                            </div>
                            {svc.displayHost && (
                              <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                                {svc.displayHost}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
                            <span className="rounded bg-muted px-2 py-0.5">
                              {svc.latencyMs != null ? `${svc.latencyMs} ms` : '—'}
                            </span>
                            <span className="rounded bg-muted px-2 py-0.5">
                              24h: {svc.uptime24hPercent != null ? `${svc.uptime24hPercent}%` : '—'}
                            </span>
                            <span className="rounded bg-muted px-2 py-0.5">
                              7d: {svc.sla7dPercent != null ? `${svc.sla7dPercent}%` : '—'}
                            </span>
                          </div>
                        </div>

                        {svc.bars.length > 0 && (
                          <div className="flex items-center gap-1" aria-label={`Histórico de ${svc.name}`}>
                            {svc.bars.map((bar, idx) => (
                              <div
                                key={`${bar.ts}-${idx}`}
                                title={`${formatDateTime(bar.ts)} · ${bar.ok ? 'Operacional' : 'Falha'} · ${bar.latencyMs}ms`}
                                className={cn(
                                  'h-5 flex-1 rounded-xs transition-opacity hover:opacity-80',
                                  bar.ok ? 'bg-emerald-500/85' : 'bg-rose-500/85',
                                )}
                              />
                            ))}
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
                <h2 className="text-sm font-semibold tracking-tight">
                  Eventos Recentes (últimas 24h)
                </h2>
                <Card>
                  <CardContent className="divide-y p-0">
                    {data.incidents.map((inc, idx) => (
                      <div
                        key={`${inc.serviceName}-${inc.ts}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-medium">{inc.serviceName}</span>
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          <span className="text-muted-foreground">{inc.summary}</span>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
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

      <footer className="mx-auto max-w-4xl px-4 pb-8 pt-2 text-center text-[11px] text-muted-foreground sm:px-6">
        Monitoramento automatizado · Atualização automática a cada 60s
      </footer>
    </div>
  );
}
