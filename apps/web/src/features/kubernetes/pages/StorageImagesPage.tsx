import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Container,
  Copy,
  FileCode2,
  HardDrive,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { monitoringApi } from '@/features/monitoring/api/monitoring.api';
import { k8sApi } from '../api/k8s.api';

export function StorageImagesPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [selectedNs, setSelectedNs] = useState('all');
  const [imageSearch, setImageSearch] = useState('');
  const [onlyDangling, setOnlyDangling] = useState(false);

  const overviewQuery = useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
  });

  const pvcsQuery = useQuery({
    queryKey: queryKeys.k8s.pvcs(selectedNs),
    queryFn: () => k8sApi.getPvcs(selectedNs),
    refetchInterval: 30_000,
  });

  const diskQuery = useQuery({
    queryKey: queryKeys.monitoring.disk,
    queryFn: monitoringApi.getDisk,
    refetchInterval: 45_000,
  });

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.pvcs(selectedNs) });
    void qc.invalidateQueries({ queryKey: queryKeys.monitoring.disk });
  };

  const deletePvcMutation = useMutation({
    mutationFn: ({ ns, name }: { ns: string; name: string }) => k8sApi.deletePvc(ns, name),
    onSuccess: (_, { ns, name }) => {
      toast.success(`PVC ${ns}/${name} removido.`);
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.pvcs(selectedNs) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover PVC.'),
  });

  const deleteImageMutation = useMutation({
    mutationFn: (id: string) => k8sApi.deleteContainerImage(id),
    onSuccess: () => {
      toast.success('Imagem containerd removida.');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.disk });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Não foi possível remover a imagem (pode estar em uso).'),
  });

  const pruneMutation = useMutation({
    mutationFn: () => monitoringApi.cleanupDisk({ target: 'images' }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(`Prune concluído: ${res.imagesRemoved} imagem(ns) removida(s).`);
      } else {
        toast.warning(res.messages.join(' · ') || 'Prune concluído com avisos.');
      }
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.disk });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao executar prune.'),
  });

  const filteredImages = useMemo(() => {
    const q = imageSearch.trim().toLowerCase();
    return (diskQuery.data?.images ?? []).filter((img) => {
      if (onlyDangling && !img.dangling) return false;
      if (!q) return true;
      return (
        img.repo.toLowerCase().includes(q) ||
        img.tag.toLowerCase().includes(q) ||
        img.id.toLowerCase().includes(q)
      );
    });
  }, [diskQuery.data?.images, imageSearch, onlyDangling]);

  const totalImagesBytes = useMemo(
    () => (diskQuery.data?.images ?? []).reduce((acc, i) => acc + i.sizeBytes, 0),
    [diskQuery.data?.images],
  );

  const pvcs = pvcsQuery.data ?? [];
  const boundCount = pvcs.filter((p) => p.status === 'Bound').length;
  const namespaces = overviewQuery.data?.namespaces ?? [];

  const pvcsPagination = usePagination(pvcs, { defaultPageSize: 20, resetKey: selectedNs });
  const imagesPagination = usePagination(filteredImages, {
    defaultPageSize: 25,
    resetKey: `${imageSearch}|${onlyDangling}`,
  });

  return (
    <div>
      <PageHeader
        title="Disco, PVCs & Imagens containerd"
        description="Gestão de PersistentVolumeClaims do K3s e limpeza granular de imagens no containerd (crictl)."
        actions={
          <Button size="sm" variant="outline" onClick={refreshAll}>
            <RefreshCw className="h-3.5 w-3.5" /> Atualizar
          </Button>
        }
      />

      <Tabs defaultValue="pvcs" className="space-y-4">
        <TabsList>
          <TabsTrigger value="pvcs" className="gap-1.5">
            <HardDrive className="h-3.5 w-3.5" /> Volumes PVCs ({pvcs.length})
          </TabsTrigger>
          <TabsTrigger value="images" className="gap-1.5">
            <Container className="h-3.5 w-3.5" /> Imagens Containerd ({diskQuery.data?.images.length ?? 0})
          </TabsTrigger>
        </TabsList>

        {/* PVCS TAB */}
        <TabsContent value="pvcs" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2 text-xs font-mono">
              <Badge variant="outline">Total: {pvcs.length}</Badge>
              <Badge variant="success">Bound: {boundCount}</Badge>
              {pvcs.length - boundCount > 0 && (
                <Badge variant="warning">Outros: {pvcs.length - boundCount}</Badge>
              )}
            </div>
            <select
              value={selectedNs}
              onChange={(e) => setSelectedNs(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 font-mono text-xs"
            >
              <option value="all">Todos namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns.name} value={ns.name}>
                  {ns.name}
                </option>
              ))}
            </select>
          </div>

          <Card>
            <CardContent className="p-0">
              {pvcsQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={pvcsQuery.error}
                    title="Erro ao listar PVCs"
                    onRetry={() => void pvcsQuery.refetch()}
                    isRetrying={pvcsQuery.isFetching}
                  />
                </div>
              ) : pvcsQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-48 w-full" />
                </div>
              ) : pvcs.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Nenhum PersistentVolumeClaim encontrado.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                          <th className="px-4 py-2.5">Namespace / PVC</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-4 py-2.5">Capacidade</th>
                          <th className="px-4 py-2.5">StorageClass</th>
                          <th className="px-4 py-2.5">Modos</th>
                          <th className="px-4 py-2.5">Criado em</th>
                          <th className="px-4 py-2.5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono tabular-nums">
                        {pvcsPagination.pageItems.map((pvc) => (
                        <tr key={`${pvc.namespace}-${pvc.name}`} className="hover:bg-muted/30">
                          <td className="px-4 py-2.5">
                            <div className="text-[11px] text-muted-foreground">{pvc.namespace}</div>
                            <div className="font-semibold">{pvc.name}</div>
                            {pvc.volumeName && (
                              <div className="text-[10px] text-muted-foreground">PV: {pvc.volumeName}</div>
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge
                              variant={
                                pvc.status === 'Bound'
                                  ? 'success'
                                  : pvc.status === 'Pending'
                                    ? 'warning'
                                    : 'secondary'
                              }
                            >
                              {pvc.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5">{pvc.capacity ?? '—'}</td>
                          <td className="px-4 py-2.5 text-muted-foreground">{pvc.storageClass ?? 'default'}</td>
                          <td className="px-4 py-2.5">
                            <div className="flex flex-wrap gap-1">
                              {pvc.accessModes.map((m) => (
                                <Badge key={m} variant="outline" className="text-[10px]">
                                  {m}
                                </Badge>
                              ))}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                            {pvc.createdAt ? formatDateTime(pvc.createdAt) : '—'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <div className="inline-flex gap-1">
                              <Button size="sm" variant="ghost" className="h-7 px-2" asChild title="YAML">
                                <Link
                                  to={`/k8s/yaml?kind=PersistentVolumeClaim&namespace=${encodeURIComponent(pvc.namespace)}&name=${encodeURIComponent(pvc.name)}`}
                                >
                                  <FileCode2 className="h-3.5 w-3.5" />
                                </Link>
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-rose-500"
                                title="Excluir PVC (PIN)"
                                disabled={deletePvcMutation.isPending}
                                onClick={async () => {
                                  if (
                                    await confirm({
                                      title: `Excluir PVC "${pvc.name}"?`,
                                      description: `Namespace: ${pvc.namespace}\nATENÇÃO: excluir o PVC pode causar perda definitiva dos dados persistentes.`,
                                      confirmLabel: 'Excluir PVC',
                                      requireTypedText: pvc.name,
                                    })
                                  ) {
                                    deletePvcMutation.mutate({ ns: pvc.namespace, name: pvc.name });
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={pvcsPagination.page}
                      pageSize={pvcsPagination.pageSize}
                      total={pvcsPagination.total}
                      onPageChange={pvcsPagination.setPage}
                      onPageSizeChange={pvcsPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* CONTAINERD IMAGES TAB */}
        <TabsContent value="images" className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Total de Imagens</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-bold tabular-nums">
                {diskQuery.data?.images.length ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Tamanho Acumulado</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-bold tabular-nums">
                {formatBytes(totalImagesBytes)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Dangling Recuperável</CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between">
                <span className="font-mono text-2xl font-bold tabular-nums text-amber-500">
                  {formatBytes(diskQuery.data?.danglingBytes ?? 0)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pruneMutation.isPending}
                  onClick={async () => {
                    if (await confirm('Remover imagens containerd não utilizadas (dangling)?')) {
                      pruneMutation.mutate();
                    }
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" /> Prune (PIN)
                </Button>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={imageSearch}
                onChange={(e) => setImageSearch(e.target.value)}
                placeholder="Filtrar por repositório, tag ou ID..."
                className="pl-8 font-mono text-xs"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <Switch checked={onlyDangling} onCheckedChange={setOnlyDangling} />
              <span>Apenas dangling (&lt;none&gt;)</span>
            </label>
          </div>

          <Card>
            <CardContent className="p-0">
              {diskQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={diskQuery.error}
                    title="Erro ao listar imagens containerd"
                    onRetry={() => void diskQuery.refetch()}
                    isRetrying={diskQuery.isFetching}
                  />
                </div>
              ) : diskQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-56 w-full" />
                </div>
              ) : filteredImages.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Nenhuma imagem containerd encontrada para o filtro atual.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                          <th className="px-4 py-2.5">Repositório</th>
                          <th className="px-4 py-2.5">Tag</th>
                          <th className="px-4 py-2.5">Image ID</th>
                          <th className="px-4 py-2.5">Tamanho</th>
                          <th className="px-4 py-2.5 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono tabular-nums">
                        {imagesPagination.pageItems.map((img) => {
                        const shortId = img.id.replace(/^sha256:/, '').slice(0, 12);
                        return (
                          <tr key={`${img.id}-${img.repo}-${img.tag}`} className="hover:bg-muted/30">
                            <td className="max-w-xs truncate px-4 py-2.5 font-semibold" title={img.repo}>
                              {img.repo}
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge variant={img.dangling ? 'warning' : 'secondary'}>{img.tag}</Badge>
                            </td>
                            <td className="px-4 py-2.5 text-muted-foreground">
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 hover:text-foreground"
                                title="Copiar ID completo"
                                onClick={() => {
                                  void navigator.clipboard.writeText(img.id).then(
                                    () => toast.success('Image ID copiado.'),
                                    () => toast.error('Não foi possível copiar o Image ID.'),
                                  );
                                }}
                              >
                                {shortId}
                                <Copy className="h-3 w-3 opacity-60" />
                              </button>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5">{formatBytes(img.sizeBytes)}</td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-rose-500"
                                title="Remover imagem (PIN)"
                                disabled={deleteImageMutation.isPending}
                                onClick={async () => {
                                  if (await confirm(`Remover imagem ${img.repo}:${img.tag} (${shortId})?`)) {
                                    deleteImageMutation.mutate(img.id);
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={imagesPagination.page}
                      pageSize={imagesPagination.pageSize}
                      total={imagesPagination.total}
                      onPageChange={imagesPagination.setPage}
                      onPageSizeChange={imagesPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
