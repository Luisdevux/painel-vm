import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Layers, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { k8sApi } from '../api/k8s.api';

export function ClusterPage() {
  const qc = useQueryClient();
  const [newNs, setNewNs] = useState('');
  const [eventFilter, setEventFilter] = useState<'all' | 'Warning' | 'Normal'>('all');
  const [eventSearch, setEventSearch] = useState('');

  const overviewQuery = useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
    refetchInterval: 15_000,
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

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title="Cluster K3s & Events"
        description="Visão geral do nó, namespaces dinâmicos e feed de eventos do Kubernetes via API nativa."
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void overviewQuery.refetch();
              void eventsQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </Button>
        }
      />

      {overviewQuery.isLoading ? (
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
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: 'Pods', val: `${ov.summary.runningPods}/${ov.summary.totalPods}`, sub: `${ov.summary.failedPods} falhos` },
              { label: 'Deployments', val: String(ov.summary.totalDeployments), sub: `${ov.summary.totalStatefulSets} STS · ${ov.summary.totalDaemonSets} DS` },
              { label: 'Namespaces', val: String(ov.namespaces.length), sub: 'descobertos dinamicamente' },
              { label: 'Services / Ingress', val: `${ov.summary.totalServices} / ${ov.summary.totalIngresses}`, sub: 'Traefik + ClusterIP' },
              { label: 'Volumes (PVC)', val: String(ov.summary.totalPvcs), sub: 'persistentes' },
            ].map((k) => (
              <Card key={k.label}>
                <CardContent className="p-4">
                  <div className="text-xs text-muted-foreground">{k.label}</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums">{k.val}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{k.sub}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Nós & Namespaces */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Server className="h-4 w-4" /> Nós do Cluster ({ov.nodes.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {ov.nodes.map((n) => (
                  <div key={n.name} className="rounded-lg border p-3.5 font-mono text-xs">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <strong className="text-sm">{n.name}</strong>
                        <Badge variant={n.status === 'Ready' ? 'success' : 'destructive'}>{n.status}</Badge>
                      </div>
                      <span className="text-muted-foreground">{n.internalIp}</span>
                    </div>
                    <div className="mt-2 grid gap-1 text-muted-foreground sm:grid-cols-2">
                      <div>K8s: {n.version}</div>
                      <div>Runtime: {n.containerRuntime}</div>
                      <div>OS: {n.osImage}</div>
                      <div>Cap: {n.cpuCapacity} CPU · {n.memoryCapacity}</div>
                    </div>
                  </div>
                ))}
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

                <div className="max-h-72 space-y-1.5 overflow-auto pr-1">
                  {ov.namespaces.map((ns) => (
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
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            disabled={deleteNs.isPending}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `EXCLUIR permanentemente o namespace "${ns.name}" e todos os recursos dentro dele?`,
                                )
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
                {t}
              </Button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          {filteredEvents.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">Nenhum evento encontrado.</p>
          ) : (
            <div className="max-h-96 space-y-1.5 overflow-auto font-mono text-xs">
              {filteredEvents.map((ev) => (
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
          )}
        </CardContent>
      </Card>
    </div>
  );
}
