import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpCircle,
  Box,
  CheckCircle2,
  Container,
  HelpCircle,
  Loader2,
  PackageCheck,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import type { ImageUpdateItem, ImageUpdateStatus } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { formatDateTime } from '@/core/utils/format';
import { monitoringApi } from '../api/monitoring.api';
import { useApplyImageUpdateMutation, useImageUpdates } from '../hooks/use-monitoring';

function shortDigest(digest: string | null): string {
  if (!digest) return '—';
  return digest.replace(/^sha256:/, '').slice(0, 12);
}

function statusBadge(status: ImageUpdateStatus) {
  switch (status) {
    case 'update_available':
      return (
        <Badge variant="warning" className="gap-1 text-[10px]">
          <ArrowUpCircle className="h-3 w-3" /> Nova versão
        </Badge>
      );
    case 'up_to_date':
      return (
        <Badge variant="success" className="gap-1 text-[10px]">
          <CheckCircle2 className="h-3 w-3" /> Atualizada
        </Badge>
      );
    case 'pinned_digest':
      return (
        <Badge variant="secondary" className="text-[10px]">
          Digest fixo
        </Badge>
      );
    case 'local_only':
      return (
        <Badge variant="outline" className="text-[10px]">
          Local
        </Badge>
      );
    case 'error':
      return (
        <Badge variant="destructive" className="gap-1 text-[10px]">
          <AlertTriangle className="h-3 w-3" /> Erro registry
        </Badge>
      );
    default:
      return (
        <Badge variant="outline" className="gap-1 text-[10px]">
          <HelpCircle className="h-3 w-3" /> Indeterminado
        </Badge>
      );
  }
}

export function ImageUpdatesPanel() {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [includeSystem, setIncludeSystem] = useState(false);
  const [forcing, setForcing] = useState(false);
  const [filterStatus, setFilterStatus] = useState<'all' | 'updates' | 'errors'>('all');

  const { data, isLoading, isError, error, refetch, isFetching } = useImageUpdates(includeSystem);
  const applyMutation = useApplyImageUpdateMutation();

  const handleForceScan = async () => {
    setForcing(true);
    try {
      const fresh = await monitoringApi.getImageUpdates({ force: true, includeSystem });
      qc.setQueryData(queryKeys.monitoring.imageUpdates(includeSystem), fresh);
      toast.success(
        fresh.summary.updatesAvailable > 0
          ? `${fresh.summary.updatesAvailable} imagem(ns) com atualização disponível.`
          : 'Todas as imagens verificadas estão atualizadas.',
      );
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao consultar registries OCI.');
    } finally {
      setForcing(false);
    }
  };

  const handleApply = async (item: ImageUpdateItem) => {
    const actionDesc =
      item.source === 'k3s'
        ? `Disparar rollout restart em ${item.namespace}/${item.workloadKind}/${item.workloadName} para puxar o novo digest de "${item.image}"?`
        : `Executar docker pull da imagem "${item.image}" para atualizar o container "${item.workloadName}"?`;

    if (!(await confirm(actionDesc))) return;

    applyMutation.mutate({
      source: item.source,
      namespace: item.namespace,
      workloadKind: item.workloadKind,
      workloadName: item.workloadName,
      image: item.image,
    });
  };

  const filteredItems = (data?.items ?? []).filter((item) => {
    if (filterStatus === 'updates') return item.status === 'update_available';
    if (filterStatus === 'errors') return item.status === 'error';
    return true;
  });

  if (isError) {
    return (
      <QueryErrorCard
        error={error}
        title="Erro ao consultar Radar de Imagens"
        onRetry={() => void refetch()}
        isRetrying={isFetching}
      />
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <PackageCheck className="h-4 w-4 text-primary" />
              Radar de Atualizações de Imagens (Docker &amp; K3s)
            </CardTitle>
            <CardDescription>
              Compara os digests SHA-256 em execução contra os manifests remotos via OCI Registry v2 (Docker Hub, GHCR, GitLab) com cache de 30 min.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 rounded-md border bg-muted/30 px-2.5 py-1 text-xs">
              <Switch checked={includeSystem} onCheckedChange={setIncludeSystem} />
              <span className="text-muted-foreground">Incluir kube-system</span>
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={forcing || isFetching}
              onClick={() => void handleForceScan()}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', (forcing || isFetching) && 'animate-spin')} />
              {forcing ? 'Verificando Registries...' : 'Verificar Agora'}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <>
              {/* Resumo KPIs */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-lg border bg-card p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Monitoradas
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums">
                    {data?.summary.total ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    Com Atualização
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                    {data?.summary.updatesAvailable ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    Atualizadas
                  </div>
                  <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {data?.summary.upToDate ?? 0}
                  </div>
                </div>
                <div className="rounded-lg border bg-card p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Última Checagem
                  </div>
                  <div className="mt-1 font-mono text-xs text-muted-foreground">
                    {data?.checkedAt ? formatDateTime(data.checkedAt) : '—'}
                    {data?.cached ? ' (cache)' : ''}
                  </div>
                </div>
              </div>

              {/* Filtros rápidos */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', `Todas (${data?.summary.total ?? 0})`],
                    ['updates', `Atualizações (${data?.summary.updatesAvailable ?? 0})`],
                    ['errors', `Erros (${data?.summary.errors ?? 0})`],
                  ] as const
                ).map(([key, label]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant={filterStatus === key ? 'default' : 'outline'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setFilterStatus(key)}
                  >
                    {label}
                  </Button>
                ))}
              </div>

              {filteredItems.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  {data?.items.length === 0
                    ? 'Nenhum workload K3s ou container Docker em execução encontrado neste servidor.'
                    : 'Nenhuma imagem corresponde ao filtro selecionado.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {filteredItems.map((item) => (
                    <div
                      key={item.id}
                      className={cn(
                        'flex flex-col gap-3 rounded-lg border p-3 text-xs sm:flex-row sm:items-center sm:justify-between',
                        item.status === 'update_available' && 'border-amber-500/40 bg-amber-500/5',
                      )}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="gap-1 font-mono text-[10px] uppercase">
                            {item.source === 'k3s' ? (
                              <Box className="h-2.5 w-2.5 text-sky-500" />
                            ) : (
                              <Container className="h-2.5 w-2.5 text-blue-500" />
                            )}
                            {item.source}
                          </Badge>
                          <span className="font-semibold">
                            {item.namespace ? `${item.namespace}/` : ''}
                            {item.workloadName}
                          </span>
                          {item.containerName !== item.workloadName && (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              ({item.containerName})
                            </span>
                          )}
                          {statusBadge(item.status)}
                        </div>

                        <div className="break-all font-mono text-[11px] text-foreground/90">
                          {item.image}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] text-muted-foreground">
                          <span>Local: {shortDigest(item.localDigest)}</span>
                          <span>Remoto: {shortDigest(item.remoteDigest)}</span>
                          <span>Registry: {item.registry}</span>
                        </div>

                        {item.error && (
                          <p className="font-mono text-[11px] text-rose-400">{item.error}</p>
                        )}
                        {item.applyHint && (
                          <p className="text-[11px] text-muted-foreground">{item.applyHint}</p>
                        )}
                      </div>

                      {item.canApply && (
                        <Button
                          size="sm"
                          variant="default"
                          className="h-8 shrink-0 text-xs"
                          disabled={applyMutation.isPending}
                          onClick={() => void handleApply(item)}
                        >
                          {applyMutation.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ArrowUpCircle className="h-3.5 w-3.5" />
                          )}
                          {item.source === 'k3s' ? 'Rollout Restart (PIN)' : 'Pull Imagem (PIN)'}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
