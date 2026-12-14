import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Cpu,
  Database,
  FileKey,
  HardDrive,
  Layers,
  Package,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { k8sApi } from '../api/k8s.api';

function formatCpuMillis(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(2)} vCPU`;
  return `${m}m`;
}

export function ClusterPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const [newNs, setNewNs] = useState('');
  const [eventFilter, setEventFilter] = useState<'all' | 'Warning' | 'Normal'>('all');
  const [eventSearch, setEventSearch] = useState('');

  const overviewQuery = useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
    refetchInterval: 15_000,
  });

  const insightsQuery = useQuery({
    queryKey: queryKeys.k8s.insights,
    queryFn: k8sApi.getInsights,
    refetchInterval: 30_000,
  });

  const eventsQuery = useQuery({
    queryKey: queryKeys.k8s.events('all'),
    queryFn: () => k8sApi.getEvents(undefined, 150),
    refetchInterval: 15_000,
  });

  const createNs = useMutation({
    mutationFn: k8sApi.createNamespace,
    onSuccess: (created) => {
      setNewNs('');
      toast.success(`Namespace "${created.name}" criado.`);
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.overview });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar namespace.'),
  });

  const deleteNs = useMutation({
    mutationFn: k8sApi.deleteNamespace,
    onSuccess: () => {
      toast.success('Exclusão de namespace solicitada.');
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.overview });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir namespace.'),
  });

  const cordonMutation = useMutation({
    mutationFn: ({ name, unschedulable }: { name: string; unschedulable: boolean }) =>
      k8sApi.cordonNode(name, unschedulable),
    onSuccess: (_res, { name, unschedulable }) => {
      toast.success(
        unschedulable
          ? `Nó "${name}" marcado como SchedulingDisabled (cordon).`
          : `Nó "${name}" liberado para novos pods (uncordon).`,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.k8s.overview });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alterar nó.'),
  });

  const handleSudoDownload = async (url: string, label: string) => {
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    toast.info(`Preparando download: ${label}...`);
    try {
      await apiClient.downloadFile(url, label);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : `Erro ao baixar ${label}.`);
    }
  };

  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    return (eventsQuery.data ?? []).filter((ev) => {
      if (eventFilter !== 'all' && ev.type !== eventFilter) return false;
      if (
        q &&
        !ev.message.toLowerCase().includes(q) &&
        !ev.involvedName.toLowerCase().includes(q) &&
        !ev.namespace.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [eventsQuery.data, eventFilter, eventSearch]);

  const handleCreateNs = (e: FormEvent) => {
    e.preventDefault();
    if (!newNs.trim()) return;
    createNs.mutate({ name: newNs.trim().toLowerCase() });
  };

  const ov = overviewQuery.data;
  const insights = insightsQuery.data;

  const nsPagination = usePagination(ov?.namespaces ?? [], { defaultPageSize: 20 });
  const eventsPagination = usePagination(filteredEvents, {
    defaultPageSize: 25,
    resetKey: `${eventFilter}|${eventSearch}`,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cluster K3s & Events"
        description="Visão geral do nó, alocação Requests/Limits, Helm releases, certificados TLS, backup do datastore e eventos."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {ov?.connected && session?.isOwner && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleSudoDownload(k8sApi.kubeconfigUrl(), 'kubeconfig.yaml')}
                >
                  <FileKey className="h-3.5 w-3.5" /> Kubeconfig (PIN)
                </Button>
                {insights?.k3sDbAvailable && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleSudoDownload(k8sApi.sqliteBackupUrl(), 'k3s-state-backup.db')}
                  >
                    <Database className="h-3.5 w-3.5" />
                    Backup K3s SQLite
                    {insights.k3sDbSizeBytes > 0 ? ` (${formatBytes(insights.k3sDbSizeBytes)})` : ''}
                  </Button>
                )}
              </>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void overviewQuery.refetch();
                void insightsQuery.refetch();
                void eventsQuery.refetch();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Atualizar
            </Button>
          </div>
        }
      />

      {overviewQuery.isError ? (
        <QueryErrorCard
          error={overviewQuery.error}
          title="Erro ao consultar cluster K3s"
          onRetry={() => void overviewQuery.refetch()}
          isRetrying={overviewQuery.isFetching}
        />
      ) : overviewQuery.isLoading ? (
        <Skeleton className="h-44 w-full" />
      ) : !ov?.connected ? (
        <Card className="border-amber-500/30">
          <CardContent className="flex items-center gap-3 py-6 text-sm text-amber-500">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <span>{ov?.error ?? 'Cluster K3s não acessível neste ambiente.'}</span>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {[
              {
                label: 'Pods',
                tip: 'Unidade básica do Kubernetes que roda 1 ou mais containers de uma aplicação.',
                val: `${ov.summary.runningPods}/${ov.summary.totalPods}`,
                sub: `${ov.summary.failedPods} falhos`,
              },
              {
                label: 'Deployments',
                tip: 'Controla réplicas e atualizações sem downtime de apps stateless. StatefulSets (STS) guardam dados fixos e DaemonSets (DS) rodam 1 cópia por nó.',
                val: String(ov.summary.totalDeployments),
                sub: `${ov.summary.totalStatefulSets} STS · ${ov.summary.totalDaemonSets} DS`,
              },
              {
                label: 'Namespaces',
                tip: 'Pastas lógicas para isolar projetos e recursos diferentes dentro do mesmo cluster K3s.',
                val: String(ov.namespaces.length),
                sub: 'descobertos dinamicamente',
              },
              {
                label: 'Services / Ingress',
                tip: 'Service dá um endereço interno estável ao app; Ingress (Traefik) roteia domínios HTTP/HTTPS externos até o Service.',
                val: `${ov.summary.totalServices} / ${ov.summary.totalIngresses}`,
                sub: 'Traefik + ClusterIP',
              },
              {
                label: 'Volumes (PVC)',
                tip: 'PersistentVolumeClaim: disco persistente que mantém dados salvos mesmo quando um container é recriado.',
                val: String(ov.summary.totalPvcs),
                sub: 'persistentes',
              },
            ].map((k) => (
              <Card key={k.label}>
                <CardContent className="p-4">
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {k.label}
                    <InfoTip text={k.tip} />
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{k.val}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{k.sub}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Erro em Insights */}
          {insightsQuery.isError && (
            <QueryErrorCard
              error={insightsQuery.error}
              title="Erro ao carregar insights do cluster (alocações, Helm, TLS, StorageClasses)"
              onRetry={() => void insightsQuery.refetch()}
              isRetrying={insightsQuery.isFetching}
            />
          )}

          {/* Alocação de Recursos por Nó */}
          {insights && insights.allocations.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Cpu className="h-4 w-4 text-primary" /> Alocação de Recursos do Nó (Requests vs Limits vs Capacidade)
                  <InfoTip text="Requests = mínimo garantido pelo Kubernetes; Limits = teto máximo que o container pode consumir antes de ser limitado ou reiniciado." />
                </CardTitle>
                <CardDescription className="text-xs">
                  Soma de requests e limits de todos os pods ativos para evitar overcommit excessivo na VM.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {insights.allocations.map((a) => {
                  const cpuReqPct = a.cpuCapacityMillis > 0 ? Math.round((a.cpuRequestedMillis / a.cpuCapacityMillis) * 100) : 0;
                  const cpuLimPct = a.cpuCapacityMillis > 0 ? Math.round((a.cpuLimitMillis / a.cpuCapacityMillis) * 100) : 0;
                  const memReqPct = a.memCapacityBytes > 0 ? Math.round((a.memRequestedBytes / a.memCapacityBytes) * 100) : 0;
                  const memLimPct = a.memCapacityBytes > 0 ? Math.round((a.memLimitBytes / a.memCapacityBytes) * 100) : 0;

                  return (
                    <div key={a.nodeName} className="space-y-3 rounded-lg border p-3.5 font-mono text-xs">
                      <div className="flex items-center justify-between">
                        <strong>{a.nodeName}</strong>
                        <Badge variant="outline">{a.podCount} pods ativos</Badge>
                      </div>
                      <div className="grid gap-4 md:grid-cols-2">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px]">
                            <span className="text-muted-foreground">CPU Requests / Limits</span>
                            <span>
                              Req: <strong>{formatCpuMillis(a.cpuRequestedMillis)}</strong> ({cpuReqPct}%) · Lim:{' '}
                              <strong className={cpuLimPct > 100 ? 'text-amber-500' : ''}>
                                {formatCpuMillis(a.cpuLimitMillis)}
                              </strong>{' '}
                              ({cpuLimPct}%) / {formatCpuMillis(a.cpuCapacityMillis)}
                            </span>
                          </div>
                          <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className={cpuReqPct > 85 ? 'h-full bg-rose-500' : 'h-full bg-sky-500'}
                              style={{ width: `${Math.min(100, cpuReqPct)}%` }}
                            />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px]">
                            <span className="text-muted-foreground">RAM Requests / Limits</span>
                            <span>
                              Req: <strong>{formatBytes(a.memRequestedBytes)}</strong> ({memReqPct}%) · Lim:{' '}
                              <strong className={memLimPct > 100 ? 'text-amber-500' : ''}>
                                {formatBytes(a.memLimitBytes)}
                              </strong>{' '}
                              ({memLimPct}%) / {formatBytes(a.memCapacityBytes)}
                            </span>
                          </div>
                          <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className={memReqPct > 85 ? 'h-full bg-rose-500' : 'h-full bg-emerald-500'}
                              style={{ width: `${Math.min(100, memReqPct)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* Nós & Namespaces */}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Server className="h-4 w-4" /> Nós do Cluster ({ov.nodes.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {ov.nodes.map((n) => (
                  <div key={n.name} className="rounded-lg border p-3.5 font-mono text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-sm">{n.name}</strong>
                        <Badge variant={n.status === 'Ready' ? 'success' : 'destructive'}>{n.status}</Badge>
                        {n.unschedulable && <Badge variant="warning">Cordon (Manutenção)</Badge>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">{n.internalIp}</span>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px]"
                          disabled={cordonMutation.isPending}
                          onClick={async () => {
                            const next = !n.unschedulable;
                            if (
                              await confirm({
                                title: next ? `Colocar nó "${n.name}" em manutenção (Cordon)?` : `Liberar nó "${n.name}" (Uncordon)?`,
                                description: next
                                  ? 'Novos pods não serão agendados neste nó até você executar Uncordon.'
                                  : 'O nó voltará a aceitar o agendamento de novos pods normalmente.',
                                confirmLabel: next ? 'Cordon (PIN)' : 'Uncordon (PIN)',
                              })
                            ) {
                              cordonMutation.mutate({ name: n.name, unschedulable: next });
                            }
                          }}
                        >
                          {n.unschedulable ? (
                            <>
                              <Play className="h-3 w-3" /> Uncordon
                            </>
                          ) : (
                            <>
                              <Pause className="h-3 w-3" /> Cordon
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                    <div className="mt-2 grid gap-1 text-muted-foreground sm:grid-cols-2">
                      <div>K8s: {n.version}</div>
                      <div>Runtime: {n.containerRuntime}</div>
                      <div>OS: {n.osImage}</div>
                      <div>Cap: {n.cpuCapacity} CPU · {n.memoryCapacity}</div>
                    </div>
                  </div>
                ))}
                {insights?.storageClasses && insights.storageClasses.length > 0 && (
                  <div className="space-y-1.5 border-t pt-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                      <HardDrive className="h-3.5 w-3.5" /> StorageClasses ({insights.storageClasses.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {insights.storageClasses.map((sc) => (
                        <div
                          key={sc.name}
                          className="flex items-center gap-1.5 rounded-md border bg-muted/25 px-2.5 py-1 font-mono text-[11px]"
                        >
                          <span className="font-semibold text-foreground">{sc.name}</span>
                          {sc.isDefault && <Badge variant="success" className="h-4 px-1 text-[9px]">padrão</Badge>}
                          <span className="text-muted-foreground">({sc.reclaimPolicy})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Layers className="h-4 w-4" /> Namespaces
                </CardTitle>
                <CardDescription>Namespaces de sistema são protegidos contra exclusão.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <form onSubmit={handleCreateNs} className="flex gap-2">
                  <Input
                    placeholder="novo-namespace (RFC-1123)"
                    value={newNs}
                    onChange={(e) => setNewNs(e.target.value)}
                    className="font-mono text-xs"
                  />
                  <Button type="submit" size="sm" className="h-9" disabled={createNs.isPending}>
                    <Plus className="h-4 w-4" /> Criar (PIN)
                  </Button>
                </form>

                <div className="space-y-1.5">
                  {nsPagination.pageItems.map((ns) => (
                    <div
                      key={ns.name}
                      className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 font-mono">
                        <span className="font-semibold">{ns.name}</span>
                        {ns.isSystem && <Badge variant="secondary">sistema</Badge>}
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="font-mono">
                          {ns.runningPodCount}/{ns.podCount} pods
                        </Badge>
                        {!ns.isSystem && (
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Excluir namespace ${ns.name}`}
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            disabled={deleteNs.isPending}
                            onClick={async () => {
                              if (
                                await confirm({
                                  title: `Excluir namespace "${ns.name}"?`,
                                  description:
                                    'Todos os Pods, Deployments, Services, Secrets e PVCs dentro deste namespace serão removidos permanentemente.',
                                  confirmLabel: 'Excluir Namespace',
                                  requireTypedText: ns.name,
                                })
                              ) {
                                deleteNs.mutate(ns.name);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <DataTablePagination
                  page={nsPagination.page}
                  pageSize={nsPagination.pageSize}
                  total={nsPagination.total}
                  onPageChange={nsPagination.setPage}
                  onPageSizeChange={nsPagination.setPageSize}
                  hideWhenSinglePage
                />
              </CardContent>
            </Card>
          </div>

          {/* Helm Releases & Certificados TLS */}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Package className="h-4 w-4 text-primary" /> Helm Releases ({insights?.helmReleases.length ?? 0})
                </CardTitle>
                <CardDescription className="text-xs">
                  Decodificados nativamente de Secrets <code>helm.sh/release.v1</code> no cluster.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!insights?.helmReleases.length ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Nenhuma release Helm v3 instalada neste cluster.
                  </p>
                ) : (
                  <div className="max-h-64 space-y-2 overflow-auto pr-1 font-mono text-xs">
                    {insights.helmReleases.map((rel) => (
                      <div key={`${rel.namespace}-${rel.name}`} className="rounded-lg border p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="text-muted-foreground">{rel.namespace}/</span>
                            <strong>{rel.name}</strong>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline">rev {rel.revision}</Badge>
                            <Badge variant={rel.status === 'deployed' ? 'success' : 'warning'}>
                              {rel.status}
                            </Badge>
                          </div>
                        </div>
                        <div className="mt-1 text-[11px] text-muted-foreground">
                          Chart: {rel.chart}
                          {rel.appVersion ? ` · App: ${rel.appVersion}` : ''}
                          {rel.updated ? ` · ${formatDateTime(rel.updated)}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" /> Certificados TLS (
                  {insights?.tlsCertificates.length ?? 0})
                </CardTitle>
                <CardDescription className="text-xs">
                  Secrets <code>kubernetes.io/tls</code> inspecionados com validade X.509 e alerta de expiração.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!insights?.tlsCertificates.length ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Nenhum Secret TLS encontrado no cluster.
                  </p>
                ) : (
                  <div className="max-h-64 space-y-2 overflow-auto pr-1 font-mono text-xs">
                    {insights.tlsCertificates.map((cert) => (
                      <div
                        key={`${cert.namespace}-${cert.secretName}`}
                        className="rounded-lg border p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="truncate">
                            <span className="text-muted-foreground">{cert.namespace}/</span>
                            <strong>{cert.secretName}</strong>
                          </div>
                          <Badge
                            variant={
                              cert.expired
                                ? 'destructive'
                                : cert.daysRemaining < 30
                                  ? 'warning'
                                  : 'success'
                            }
                          >
                            {cert.expired ? 'Expirado' : `${cert.daysRemaining}d restantes`}
                          </Badge>
                        </div>
                        <div className="mt-1 truncate text-[11px] text-muted-foreground">
                          {cert.sans.length > 0 ? cert.sans.join(', ') : cert.subject}
                        </div>
                        <div className="mt-0.5 text-[10px] text-muted-foreground">
                          Expira em: {formatDateTime(cert.notAfter)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* Cluster Events */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Eventos do Cluster ({filteredEvents.length})</CardTitle>
            <CardDescription>Essencial para diagnosticar ImagePullBackOff, OOMKilled e falhas de agendamento.</CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Buscar evento..."
              value={eventSearch}
              onChange={(e) => setEventSearch(e.target.value)}
              className="h-8 w-48 text-xs"
            />
            {(['all', 'Warning', 'Normal'] as const).map((t) => (
              <Button
                key={t}
                size="sm"
                variant={eventFilter === t ? 'default' : 'outline'}
                className="h-8 text-xs"
                onClick={() => setEventFilter(t)}
              >
                {t === 'all' ? 'Todos' : t}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {eventsQuery.isError ? (
            <QueryErrorCard
              error={eventsQuery.error}
              title="Erro ao carregar eventos do cluster"
              onRetry={() => void eventsQuery.refetch()}
              isRetrying={eventsQuery.isFetching}
            />
          ) : filteredEvents.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">Nenhum evento encontrado.</p>
          ) : (
            <>
              <div className="space-y-1.5 font-mono text-xs">
                {eventsPagination.pageItems.map((ev) => (
                  <div key={ev.uid} className="rounded-lg border p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={ev.type === 'Warning' ? 'warning' : 'secondary'}>{ev.reason}</Badge>
                        <span className="text-sky-400">
                          {ev.namespace}/{ev.involvedKind}:{ev.involvedName}
                        </span>
                        <span className="text-muted-foreground">x{ev.count}</span>
                      </div>
                      <span className="text-muted-foreground">
                        {ev.lastTimestamp ? formatDateTime(ev.lastTimestamp) : '—'}
                      </span>
                    </div>
                    <p className="mt-1 text-foreground">{ev.message}</p>
                  </div>
                ))}
              </div>
              <DataTablePagination
                page={eventsPagination.page}
                pageSize={eventsPagination.pageSize}
                total={eventsPagination.total}
                onPageChange={eventsPagination.setPage}
                onPageSizeChange={eventsPagination.setPageSize}
              />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
