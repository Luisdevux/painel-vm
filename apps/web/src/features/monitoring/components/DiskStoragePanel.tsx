import { HardDrive, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { usePagination } from '@/core/hooks/use-pagination';
import { formatBytes } from '@/core/utils/format';
import { useDiskCleanupMutation, useDiskOverview } from '../hooks/use-monitoring';

export function DiskStoragePanel() {
  const confirm = useConfirm();
  const { data, isLoading, isError, error, refetch, isFetching } = useDiskOverview();
  const cleanup = useDiskCleanupMutation();
  const imagesPagination = usePagination(data?.images ?? [], { defaultPageSize: 10 });

  if (isError) {
    return (
      <QueryErrorCard
        error={error}
        title="Erro ao analisar uso de disco"
        onRetry={() => void refetch()}
        isRetrying={isFetching}
      />
    );
  }

  if (isLoading) {
    return <Skeleton className="h-72 w-full" />;
  }

  const maxDirBytes = data?.directories[0]?.bytes || 1;

  return (
    <div className="space-y-4">
      {/* Ações de limpeza */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <HardDrive className="h-4 w-4" />
              Espaço Recuperável & Manutenção
            </CardTitle>
            <CardDescription>
              Ações de limpeza exigem desbloqueio via PIN (modo elevado) e ficam registradas em Auditoria.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              Reescanear
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={cleanup.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Remover imagens containerd não utilizadas?',
                    description: 'Executa prune de imagens órfãs (dangling) no containerd.',
                    confirmLabel: 'Executar Prune (PIN)',
                  })
                ) {
                  cleanup.mutate('images');
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Prune Imagens
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={cleanup.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Limpar cache APT?',
                    description: 'Remove arquivos .deb antigos em /var/cache/apt/archives.',
                    confirmLabel: 'Limpar APT (PIN)',
                  })
                ) {
                  cleanup.mutate('apt');
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Limpar APT
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={cleanup.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Executar limpeza completa?',
                    description: 'Remove imagens containerd órfãs, cache APT e logs antigos do journald.',
                    confirmLabel: 'Limpar Agora',
                  })
                ) {
                  cleanup.mutate('all');
                }
              }}
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Limpeza Completa
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="text-xs text-muted-foreground">Total Recuperável</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums">
                {formatBytes(data?.reclaimableBytes ?? 0)}
              </div>
            </div>
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="text-xs text-muted-foreground">Imagens Órfãs (dangling)</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-500">
                {formatBytes(data?.danglingBytes ?? 0)}
              </div>
            </div>
            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="text-xs text-muted-foreground">Cache APT</div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums">
                {formatBytes(data?.aptCacheBytes ?? 0)}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* Partições e Diretórios */}
        <Card>
          <CardHeader>
            <CardTitle>Partições & Diretórios Principais</CardTitle>
            <CardDescription>Consumo real via df e du no host Ubuntu</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Partições Montadas
              </h4>
              {!data?.mounts.length ? (
                <p className="text-xs text-muted-foreground">
                  Dados de partições Linux indisponíveis neste ambiente.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.mounts.map((m) => (
                    <div key={m.mount} className="space-y-1">
                      <div className="flex justify-between font-mono text-xs tabular-nums">
                        <span>
                          <strong>{m.mount}</strong>{' '}
                          <span className="text-muted-foreground">({m.filesystem})</span>
                        </span>
                        <span>
                          {formatBytes(m.usedBytes)} / {formatBytes(m.totalBytes)} ({m.usedPercent}%)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={`h-full rounded-full ${
                            m.usedPercent >= 85
                              ? 'bg-rose-500'
                              : m.usedPercent >= 65
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                          }`}
                          style={{ width: `${Math.min(100, m.usedPercent)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Maiores Diretórios
              </h4>
              {!data?.directories.length ? (
                <p className="text-xs text-muted-foreground">Nenhum diretório escaneado.</p>
              ) : (
                <div className="space-y-2.5">
                  {data.directories.map((dir) => {
                    const pct = Math.min(100, (dir.bytes / maxDirBytes) * 100);
                    return (
                      <div key={dir.path} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium">
                            {dir.label}{' '}
                            <span className="font-mono text-muted-foreground">{dir.path}</span>
                          </span>
                          <span className="font-mono tabular-nums">{formatBytes(dir.bytes)}</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-sky-500" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Imagens containerd */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Imagens Containerd (K3s)</CardTitle>
              <CardDescription>Listadas diretamente via crictl</CardDescription>
            </div>
            <Badge variant="outline" className="font-mono">
              {data?.images.length ?? 0} imagens
            </Badge>
          </CardHeader>
          <CardContent>
            {!data?.images.length ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                Nenhuma imagem containerd listada neste ambiente.
              </p>
            ) : (
              <>
                <div className="space-y-2">
                  {imagesPagination.pageItems.map((img) => {
                    const shortRepo = img.repo.replace('docker.io/', '').replace('registry.gitlab.com/', '');
                    return (
                      <div
                        key={`${img.id}-${img.repo}-${img.tag}`}
                        className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-mono">
                            <span className="truncate font-medium">{shortRepo}</span>
                            <span className="text-muted-foreground">:{img.tag}</span>
                            {img.dangling && <Badge variant="destructive">dangling</Badge>}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            ID: {img.id.slice(0, 14)}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono font-semibold tabular-nums">
                          {formatBytes(img.sizeBytes)}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <DataTablePagination
                  page={imagesPagination.page}
                  pageSize={imagesPagination.pageSize}
                  total={imagesPagination.total}
                  onPageChange={imagesPagination.setPage}
                  onPageSizeChange={imagesPagination.setPageSize}
                  pageSizeOptions={[10, 20, 50]}
                  hideWhenSinglePage
                />
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
