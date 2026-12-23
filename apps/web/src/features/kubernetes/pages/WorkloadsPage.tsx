import { lazy, Suspense, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  Clock,
  FileCode2,
  FileText,
  History,
  Info,
  Minus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCw,
  Search,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import type { K8sJob, K8sPod, K8sWorkload } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { k8sApi } from '../api/k8s.api';
import { DeployWizardDialog } from '../components/DeployWizardDialog';
import { PodDescribeDialog } from '../components/PodDescribeDialog';
import { PodLogsDialog, type WorkloadLogsTarget } from '../components/PodLogsDialog';
import { useStartWorkload } from '../start/StartWorkloadProvider';

const PodExecDialog = lazy(() =>
  import('../components/PodExecDialog').then((m) => ({ default: m.PodExecDialog })),
);

const YAML_KIND_MAP: Record<K8sWorkload['kind'], string> = {
  deployment: 'Deployment',
  statefulset: 'StatefulSet',
  daemonset: 'DaemonSet',
  cronjob: 'CronJob',
};

export function WorkloadsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const { checkDependencies, checking } = useStartWorkload();
  const [selectedNs, setSelectedNs] = useState('all');
  const [workloadSearch, setWorkloadSearch] = useState('');
  const [podSearch, setPodSearch] = useState('');
  const [jobSearch, setJobSearch] = useState('');

  const [logsPod, setLogsPod] = useState<K8sPod | null>(null);
  const [logsWorkload, setLogsWorkload] = useState<WorkloadLogsTarget | null>(null);
  const [execPod, setExecPod] = useState<K8sPod | null>(null);
  const [describePod, setDescribePod] = useState<K8sPod | null>(null);
  const [deployOpen, setDeployOpen] = useState(false);

  const [imageTarget, setImageTarget] = useState<{
    workload: K8sWorkload;
    containerName: string;
    image: string;
  } | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<K8sWorkload | null>(null);

  const overviewQuery = useQuery({
    queryKey: queryKeys.k8s.overview,
    queryFn: k8sApi.getOverview,
  });

  const workloadsQuery = useQuery({
    queryKey: queryKeys.k8s.workloads(selectedNs),
    queryFn: () => k8sApi.getWorkloads(selectedNs),
    refetchInterval: 15_000,
  });

  const podsQuery = useQuery({
    queryKey: queryKeys.k8s.pods(selectedNs),
    queryFn: () => k8sApi.getPods(selectedNs),
    refetchInterval: 10_000,
  });

  const jobsQuery = useQuery({
    queryKey: queryKeys.k8s.jobs(selectedNs),
    queryFn: () => k8sApi.getJobs(selectedNs),
    refetchInterval: 15_000,
  });

  const revisionsQuery = useQuery({
    queryKey: rollbackTarget
      ? queryKeys.k8s.revisions(rollbackTarget.namespace, rollbackTarget.name)
      : ['k8s', 'revisions', 'none'],
    queryFn: () => k8sApi.getDeploymentRevisions(rollbackTarget!.namespace, rollbackTarget!.name),
    enabled: Boolean(rollbackTarget),
  });

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.overview });
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.workloads(selectedNs) });
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.pods(selectedNs) });
    void qc.invalidateQueries({ queryKey: queryKeys.k8s.jobs(selectedNs) });
    void qc.invalidateQueries({ queryKey: ['k8s', 'revisions'] });
  };

  const scaleMutation = useMutation({
    mutationFn: ({ w, replicas }: { w: K8sWorkload; replicas: number }) =>
      k8sApi.scaleWorkload(w.kind, w.namespace, w.name, replicas),
    onSuccess: (_, { w, replicas }) => {
      toast.success(`${w.kind}/${w.name} escalado para ${replicas} réplica(s).`);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao escalar.'),
  });

  const restartMutation = useMutation({
    mutationFn: (w: K8sWorkload) => k8sApi.restartWorkload(w.kind, w.namespace, w.name),
    onSuccess: (_, w) => {
      toast.success(`Rollout restart iniciado em ${w.kind}/${w.name}.`);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao reiniciar.'),
  });

  const imageMutation = useMutation({
    mutationFn: (vars: { workload: K8sWorkload; containerName: string; image: string }) =>
      k8sApi.updateWorkloadImage(
        vars.workload.kind,
        vars.workload.namespace,
        vars.workload.name,
        vars.containerName,
        vars.image.trim(),
      ),
    onSuccess: () => {
      toast.success('Imagem atualizada com sucesso.');
      setImageTarget(null);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao trocar imagem.'),
  });

  const rollbackMutation = useMutation({
    mutationFn: (revision?: number) =>
      k8sApi.rollbackDeployment(rollbackTarget!.namespace, rollbackTarget!.name, revision),
    onSuccess: (res) => {
      toast.success(`Rollback concluído para a revisão #${res.rolledBackTo}.`);
      setRollbackTarget(null);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no rollback.'),
  });

  const deletePodMutation = useMutation({
    mutationFn: (p: K8sPod) => k8sApi.deletePod(p.namespace, p.name),
    onSuccess: (_, p) => {
      toast.success(`Pod ${p.name} removido/reiniciado.`);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao deletar pod.'),
  });

  const deleteWorkloadMutation = useMutation({
    mutationFn: (w: K8sWorkload) => k8sApi.deleteWorkload(w.kind, w.namespace, w.name),
    onSuccess: (_, w) => {
      toast.success(`${w.kind}/${w.name} removido.`);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover workload.'),
  });

  const triggerCronMutation = useMutation({
    mutationFn: (w: K8sWorkload) => k8sApi.triggerCronJob(w.namespace, w.name),
    onSuccess: (res) => {
      toast.success(`Job manual criado: ${res.jobName}`);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao disparar CronJob.'),
  });

  const suspendCronMutation = useMutation({
    mutationFn: ({ w, suspended }: { w: K8sWorkload; suspended: boolean }) =>
      k8sApi.toggleCronJobSuspend(w.namespace, w.name, suspended),
    onSuccess: (_, { w, suspended }) => {
      toast.success(`CronJob ${w.name} ${suspended ? 'pausado' : 'retomado'}.`);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar CronJob.'),
  });

  const deleteJobMutation = useMutation({
    mutationFn: (j: K8sJob) => k8sApi.deleteJob(j.namespace, j.name),
    onSuccess: (_, j) => {
      toast.success(`Job ${j.name} removido.`);
      invalidateAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir Job.'),
  });

  const handleScale = async (w: K8sWorkload, replicas: number) => {
    if (replicas > w.desiredReplicas && w.desiredReplicas === 0) {
      const ok = await checkDependencies(w, { action: 'scale', replicas });
      if (!ok) return;
    }
    scaleMutation.mutate({ w, replicas });
  };

  const handleRestart = async (w: K8sWorkload) => {
    const ok = await checkDependencies(w, { action: 'restart' });
    if (!ok) return;
    restartMutation.mutate(w);
  };

  const handleOpenExec = async (pod: K8sPod) => {
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    setExecPod(pod);
  };

  const namespaces = overviewQuery.data?.namespaces ?? [];

  const filteredWorkloads = useMemo(() => {
    const q = workloadSearch.trim().toLowerCase();
    return (workloadsQuery.data ?? []).filter(
      (w) =>
        !q ||
        w.name.toLowerCase().includes(q) ||
        w.namespace.toLowerCase().includes(q) ||
        w.kind.toLowerCase().includes(q) ||
        w.containers.some((c) => c.image.toLowerCase().includes(q)),
    );
  }, [workloadsQuery.data, workloadSearch]);
  const workloadsPagination = usePagination(filteredWorkloads, {
    defaultPageSize: 20,
    resetKey: `${selectedNs}|${workloadSearch}`,
  });

  const filteredPods = useMemo(() => {
    const q = podSearch.trim().toLowerCase();
    return (podsQuery.data ?? []).filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.namespace.toLowerCase().includes(q) ||
        p.phase.toLowerCase().includes(q),
    );
  }, [podsQuery.data, podSearch]);
  const podsPagination = usePagination(filteredPods, {
    defaultPageSize: 20,
    resetKey: `${selectedNs}|${podSearch}`,
  });

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return (jobsQuery.data ?? []).filter(
      (j) =>
        !q ||
        j.name.toLowerCase().includes(q) ||
        j.namespace.toLowerCase().includes(q) ||
        j.status.toLowerCase().includes(q) ||
        (j.ownerCronJob ?? '').toLowerCase().includes(q),
    );
  }, [jobsQuery.data, jobSearch]);
  const jobsPagination = usePagination(filteredJobs, {
    defaultPageSize: 20,
    resetKey: `${selectedNs}|${jobSearch}`,
  });

  return (
    <div>
      <PageHeader
        title="Workloads & Pods"
        description="Controle granular por workload (escala, restart, imagem, rollback) e inspeção viva de Pods."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar por namespace"
              value={selectedNs}
              onChange={(e) => setSelectedNs(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-3 font-mono text-xs"
            >
              <option value="all">Todos namespaces</option>
              {namespaces.map((ns) => (
                <option key={ns.name} value={ns.name}>
                  {ns.name} ({ns.podCount})
                </option>
              ))}
            </select>
            <Button size="sm" onClick={() => setDeployOpen(true)}>
              <Rocket className="h-3.5 w-3.5" /> Novo Deploy
            </Button>
            <Button size="sm" variant="outline" onClick={invalidateAll} aria-label="Atualizar workloads e pods">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      <Tabs defaultValue="workloads" className="space-y-4">
        <TabsList>
          <TabsTrigger value="workloads" className="gap-1.5">
            <Box className="h-3.5 w-3.5" /> Workloads ({workloadsQuery.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="pods" className="gap-1.5">
            <Terminal className="h-3.5 w-3.5" /> Pods ({podsQuery.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="jobs" className="gap-1.5">
            <Clock className="h-3.5 w-3.5" /> Jobs ({jobsQuery.data?.length ?? 0})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="workloads" className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={workloadSearch}
              onChange={(e) => setWorkloadSearch(e.target.value)}
              placeholder="Filtrar workloads por nome, tipo ou imagem..."
              aria-label="Filtrar workloads"
              className="h-8 pl-8 font-mono text-xs"
            />
          </div>
          {workloadsQuery.isError ? (
            <QueryErrorCard
              error={workloadsQuery.error}
              title="Erro ao carregar workloads"
              onRetry={() => void workloadsQuery.refetch()}
              isRetrying={workloadsQuery.isFetching}
            />
          ) : workloadsQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : !filteredWorkloads.length ? (
            <Card>
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                Nenhum workload encontrado para o filtro selecionado.
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="space-y-2.5">
                {workloadsPagination.pageItems.map((w) => {
                const scalable = w.kind === 'deployment' || w.kind === 'statefulset';
                const firstContainer = w.containers[0];
                return (
                  <Card key={`${w.kind}-${w.namespace}-${w.name}`}>
                    <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="font-mono text-[10px] uppercase">
                            {w.kind}
                          </Badge>
                          <span className="font-mono text-xs text-muted-foreground">{w.namespace} /</span>
                          <span className="font-mono text-sm font-semibold">{w.name}</span>
                          {w.kind === 'cronjob' ? (
                            <>
                              {w.schedule && (
                                <Badge variant="secondary" className="font-mono text-[10px]">
                                  {w.schedule}
                                </Badge>
                              )}
                              {w.suspended && (
                                <Badge variant="warning" className="font-mono text-[10px]">
                                  Pausado
                                </Badge>
                              )}
                            </>
                          ) : (
                            <Badge
                              variant={
                                w.desiredReplicas === 0
                                  ? 'secondary'
                                  : w.readyReplicas >= w.desiredReplicas
                                    ? 'success'
                                    : 'warning'
                              }
                              className="font-mono"
                            >
                              {w.readyReplicas}/{w.desiredReplicas} ready
                            </Badge>
                          )}
                          {w.revision && (
                            <span className="font-mono text-[11px] text-muted-foreground">rev #{w.revision}</span>
                          )}
                        </div>
                        <div className="truncate font-mono text-xs text-muted-foreground">
                          {w.containers.map((c) => `${c.name}: ${c.image}`).join(' · ')}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {scalable && (
                          <div className="inline-flex items-center rounded-md border">
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              disabled={w.desiredReplicas <= 0 || scaleMutation.isPending}
                              onClick={() => scaleMutation.mutate({ w, replicas: Math.max(0, w.desiredReplicas - 1) })}
                              title="Reduzir réplica"
                            >
                              <Minus className="h-3 w-3" />
                            </Button>
                            <span className="px-2 font-mono text-xs tabular-nums">{w.desiredReplicas}</span>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              disabled={scaleMutation.isPending || checking}
                              onClick={() => void handleScale(w, w.desiredReplicas + 1)}
                              title="Aumentar réplica"
                            >
                              <Plus className="h-3 w-3" />
                            </Button>
                          </div>
                        )}

                        {w.kind !== 'cronjob' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            disabled={restartMutation.isPending || checking}
                            onClick={() => void handleRestart(w)}
                          >
                            <RotateCw className="h-3 w-3" /> Restart
                          </Button>
                        )}

                        {w.kind !== 'cronjob' && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() =>
                              setLogsWorkload({
                                kind: w.kind as 'deployment' | 'statefulset' | 'daemonset',
                                namespace: w.namespace,
                                name: w.name,
                              })
                            }
                            title="Logs agregados de todos os pods deste workload"
                          >
                            <FileText className="h-3 w-3" /> Logs
                          </Button>
                        )}

                        {w.kind === 'cronjob' && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              disabled={triggerCronMutation.isPending}
                              onClick={() => triggerCronMutation.mutate(w)}
                            >
                              <Play className="h-3 w-3 text-emerald-500" /> Executar Agora
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              disabled={suspendCronMutation.isPending}
                              onClick={() => suspendCronMutation.mutate({ w, suspended: !w.suspended })}
                            >
                              {w.suspended ? (
                                <>
                                  <Play className="h-3 w-3" /> Retomar
                                </>
                              ) : (
                                <>
                                  <Pause className="h-3 w-3" /> Pausar
                                </>
                              )}
                            </Button>
                          </>
                        )}

                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon"
                              variant="outline"
                              className="h-7 w-7"
                              aria-label={`Mais ações para ${w.name}`}
                              title="Mais ações"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {firstContainer && w.kind !== 'cronjob' && (
                              <DropdownMenuItem
                                onSelect={() =>
                                  setImageTarget({
                                    workload: w,
                                    containerName: firstContainer.name,
                                    image: firstContainer.image,
                                  })
                                }
                              >
                                <Pencil className="h-3.5 w-3.5" /> Trocar Imagem (PIN)
                              </DropdownMenuItem>
                            )}
                            {w.kind === 'deployment' && (
                              <DropdownMenuItem onSelect={() => setRollbackTarget(w)}>
                                <History className="h-3.5 w-3.5" /> Histórico & Rollback
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem
                              onSelect={() =>
                                navigate(
                                  `/k8s/yaml?kind=${YAML_KIND_MAP[w.kind]}&namespace=${encodeURIComponent(w.namespace)}&name=${encodeURIComponent(w.name)}`,
                                )
                              }
                            >
                              <FileCode2 className="h-3.5 w-3.5" /> Editar YAML
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="text-rose-500 focus:text-rose-500"
                              disabled={deleteWorkloadMutation.isPending}
                              onSelect={() => {
                                void (async () => {
                                  if (
                                    await confirm({
                                      title: `Excluir ${w.kind} "${w.name}"?`,
                                      description: `Namespace: ${w.namespace}\nEsta ação removerá permanentemente o workload.`,
                                      confirmLabel: 'Excluir Workload',
                                      requireTypedText: w.name,
                                    })
                                  ) {
                                    deleteWorkloadMutation.mutate(w);
                                  }
                                })();
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Excluir Workload (PIN)
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </CardContent>
                  </Card>
                );
                })}
              </div>
              <DataTablePagination
                page={workloadsPagination.page}
                pageSize={workloadsPagination.pageSize}
                total={workloadsPagination.total}
                onPageChange={workloadsPagination.setPage}
                onPageSizeChange={workloadsPagination.setPageSize}
              />
            </>
          )}
        </TabsContent>

        <TabsContent value="pods" className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={podSearch}
              onChange={(e) => setPodSearch(e.target.value)}
              placeholder="Filtrar pods por nome, namespace ou status..."
              aria-label="Filtrar pods"
              className="h-8 pl-8 font-mono text-xs"
            />
          </div>
          <Card>
            <CardContent className="p-0">
              {podsQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={podsQuery.error}
                    title="Erro ao carregar pods"
                    onRetry={() => void podsQuery.refetch()}
                    isRetrying={podsQuery.isFetching}
                  />
                </div>
              ) : podsQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-64 w-full" />
                </div>
              ) : !filteredPods.length ? (
                <p className="py-12 text-center text-sm text-muted-foreground">Nenhum pod encontrado.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                          <th className="px-4 py-2.5">Namespace / Pod</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-4 py-2.5">CPU / RAM</th>
                          <th className="px-4 py-2.5">Restarts</th>
                          <th className="px-4 py-2.5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono tabular-nums">
                        {podsPagination.pageItems.map((p) => (
                          <tr key={`${p.namespace}-${p.name}`} className="hover:bg-muted/30">
                            <td className="px-4 py-2.5">
                              <div className="text-[11px] text-muted-foreground">{p.namespace}</div>
                              <div className="font-semibold">{p.name}</div>
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge variant={p.ready ? 'success' : p.phase === 'Pending' ? 'warning' : 'destructive'}>
                                {p.phase}
                              </Badge>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                              {p.cpuUsage ?? '—'} · {p.memUsage ?? '—'}
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge variant={p.restarts > 0 ? 'warning' : 'secondary'}>{p.restarts}</Badge>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right">
                              <div className="inline-flex gap-1">
                                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setDescribePod(p)} title="Describe" aria-label={`Describe do pod ${p.name}`}>
                                  <Info className="h-3.5 w-3.5" />
                                </Button>
                                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setLogsPod(p)} title="Logs ao vivo" aria-label={`Logs do pod ${p.name}`}>
                                  <FileText className="h-3.5 w-3.5" />
                                </Button>
                                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void handleOpenExec(p)} title="Terminal Exec (PIN)" aria-label={`Terminal exec no pod ${p.name}`}>
                                  <Terminal className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-rose-500"
                                  title="Excluir/Reiniciar Pod (PIN)"
                                  aria-label={`Excluir pod ${p.name}`}
                                  disabled={deletePodMutation.isPending}
                                  onClick={async () => {
                                    if (
                                      await confirm({
                                        title: `Excluir pod "${p.name}"?`,
                                        description: `Namespace: ${p.namespace}`,
                                        confirmLabel: 'Excluir Pod',
                                      })
                                    ) {
                                      deletePodMutation.mutate(p);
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
                      page={podsPagination.page}
                      pageSize={podsPagination.pageSize}
                      total={podsPagination.total}
                      onPageChange={podsPagination.setPage}
                      onPageSizeChange={podsPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="jobs" className="space-y-3">
          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={jobSearch}
              onChange={(e) => setJobSearch(e.target.value)}
              placeholder="Filtrar jobs por nome, status ou CronJob..."
              aria-label="Filtrar jobs"
              className="h-8 pl-8 font-mono text-xs"
            />
          </div>
          <Card>
            <CardContent className="p-0">
              {jobsQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={jobsQuery.error}
                    title="Erro ao carregar jobs"
                    onRetry={() => void jobsQuery.refetch()}
                    isRetrying={jobsQuery.isFetching}
                  />
                </div>
              ) : jobsQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-48 w-full" />
                </div>
              ) : !filteredJobs.length ? (
                <p className="py-12 text-center text-sm text-muted-foreground">Nenhum Job encontrado.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                          <th className="px-4 py-2.5">Namespace / Job</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-4 py-2.5">Progresso</th>
                          <th className="px-4 py-2.5">Origem / Início</th>
                          <th className="px-4 py-2.5 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono tabular-nums">
                        {jobsPagination.pageItems.map((j) => (
                          <tr key={`${j.namespace}-${j.name}`} className="hover:bg-muted/30">
                            <td className="px-4 py-2.5">
                              <div className="text-[11px] text-muted-foreground">{j.namespace}</div>
                              <div className="font-semibold">{j.name}</div>
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge
                                variant={
                                  j.status === 'Succeeded'
                                    ? 'success'
                                    : j.status === 'Failed'
                                      ? 'destructive'
                                      : 'warning'
                                }
                              >
                                {j.status}
                              </Badge>
                            </td>
                            <td className="px-4 py-2.5 text-muted-foreground">
                              {j.succeeded}/{j.completions ?? 1} ok · {j.active} ativo · {j.failed} falha
                            </td>
                            <td className="px-4 py-2.5 text-muted-foreground">
                              <div>{j.ownerCronJob ? `CronJob: ${j.ownerCronJob}` : 'Manual / Standalone'}</div>
                              <div className="text-[11px]">
                                {j.startTime ? formatDateTime(j.startTime) : '—'}
                                {j.completionTime ? ` → ${formatDateTime(j.completionTime)}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-rose-500"
                                title="Excluir Job (PIN)"
                                aria-label={`Excluir Job ${j.name}`}
                                disabled={deleteJobMutation.isPending}
                                onClick={async () => {
                                  if (
                                    await confirm({
                                      title: `Excluir Job "${j.name}"?`,
                                      description: `Namespace: ${j.namespace}`,
                                      confirmLabel: 'Excluir Job',
                                    })
                                  ) {
                                    deleteJobMutation.mutate(j);
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={jobsPagination.page}
                      pageSize={jobsPagination.pageSize}
                      total={jobsPagination.total}
                      onPageChange={jobsPagination.setPage}
                      onPageSizeChange={jobsPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Modais */}
      <PodLogsDialog
        pod={logsPod}
        workloadTarget={logsWorkload}
        onClose={() => {
          setLogsPod(null);
          setLogsWorkload(null);
        }}
      />
      {execPod && (
        <Suspense fallback={null}>
          <PodExecDialog pod={execPod} onClose={() => setExecPod(null)} />
        </Suspense>
      )}
      <PodDescribeDialog pod={describePod} onClose={() => setDescribePod(null)} />
      <DeployWizardDialog
        open={deployOpen}
        onOpenChange={setDeployOpen}
        namespaces={namespaces}
        defaultNamespace={selectedNs !== 'all' ? selectedNs : undefined}
      />

      {/* Dialog Trocar Imagem */}
      <Dialog open={Boolean(imageTarget)} onOpenChange={(o) => !o && setImageTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              Atualizar Imagem — {imageTarget?.workload.namespace}/{imageTarget?.workload.name}
            </DialogTitle>
            <DialogDescription>Container: {imageTarget?.containerName} (exige PIN)</DialogDescription>
          </DialogHeader>
          {imageTarget && imageTarget.workload.containers.length > 1 && (
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Selecionar Container</label>
              <select
                value={imageTarget.containerName}
                onChange={(e) => {
                  const nextName = e.target.value;
                  const found = imageTarget.workload.containers.find((c) => c.name === nextName);
                  setImageTarget((prev) =>
                    prev
                      ? { ...prev, containerName: nextName, image: found?.image ?? prev.image }
                      : null,
                  );
                }}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
              >
                {imageTarget.workload.containers.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <Input
            value={imageTarget?.image ?? ''}
            onChange={(e) =>
              setImageTarget((prev) => (prev ? { ...prev, image: e.target.value } : null))
            }
            className="font-mono text-xs"
            placeholder="repo/imagem:tag"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setImageTarget(null)}>
              Cancelar
            </Button>
            <Button
              disabled={imageMutation.isPending || !imageTarget?.image.trim()}
              onClick={() => {
                if (!imageTarget || !imageTarget.image.trim()) return;
                imageMutation.mutate(imageTarget);
              }}
            >
              Aplicar Nova Imagem
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Histórico & Rollback */}
      <Dialog open={Boolean(rollbackTarget)} onOpenChange={(o) => !o && setRollbackTarget(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              Revisões & Rollback — {rollbackTarget?.namespace}/{rollbackTarget?.name}
            </DialogTitle>
            <DialogDescription>Escolha uma revisão anterior de ReplicaSet para restaurar (PIN).</DialogDescription>
          </DialogHeader>
          <div className="max-h-72 space-y-2 overflow-auto">
            {revisionsQuery.isError ? (
              <QueryErrorCard
                error={revisionsQuery.error}
                title="Erro ao carregar histórico de revisões"
                onRetry={() => void revisionsQuery.refetch()}
                isRetrying={revisionsQuery.isFetching}
              />
            ) : revisionsQuery.isLoading ? (
              <Skeleton className="h-28 w-full" />
            ) : !revisionsQuery.data?.length ? (
              <p className="text-xs text-muted-foreground">Nenhuma revisão encontrada.</p>
            ) : (
              revisionsQuery.data.map((rev) => (
                <div
                  key={rev.replicaSetName}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 font-mono text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>Rev #{rev.revision}</strong>
                      {rev.isCurrent && <Badge variant="success">Atual</Badge>}
                      <span className="text-[11px] text-muted-foreground">
                        {rev.createdAt ? formatDateTime(rev.createdAt) : ''}
                      </span>
                    </div>
                    <div className="truncate text-muted-foreground">{rev.images.join(', ')}</div>
                  </div>
                  {!rev.isCurrent && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rollbackMutation.isPending}
                      onClick={async () => {
                        if (
                          await confirm({
                            title: `Restaurar revisão #${rev.revision}?`,
                            description: `Deployment ${rollbackTarget?.namespace}/${rollbackTarget?.name} voltará para: ${rev.images.join(', ')}`,
                            confirmLabel: 'Confirmar Rollback',
                            variant: 'default',
                          })
                        ) {
                          rollbackMutation.mutate(rev.revision);
                        }
                      }}
                    >
                      Restaurar
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
