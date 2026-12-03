import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Box,
  ExternalLink,
  FileCode2,
  FileText,
  GitBranch,
  Globe,
  Info,
  Minus,
  Plus,
  RefreshCw,
  Rocket,
  RotateCw,
  Search,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import type { K8sPod, K8sWorkload } from '@vmcontrol/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { k8sApi } from '@/features/kubernetes/api/k8s.api';
import { PodDescribeDialog } from '@/features/kubernetes/components/PodDescribeDialog';
import { PodLogsDialog } from '@/features/kubernetes/components/PodLogsDialog';
import { appsApi } from '../api/apps.api';

const YAML_KIND_MAP: Record<K8sWorkload['kind'], string> = {
  deployment: 'Deployment',
  statefulset: 'StatefulSet',
  daemonset: 'DaemonSet',
  cronjob: 'CronJob',
};

export function ProjectsHubPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [onlyUnhealthy, setOnlyUnhealthy] = useState(false);
  const [logsPod, setLogsPod] = useState<K8sPod | null>(null);
  const [describePod, setDescribePod] = useState<K8sPod | null>(null);

  const projectsQuery = useQuery({
    queryKey: queryKeys.apps.projects,
    queryFn: appsApi.getProjects,
    refetchInterval: 15_000,
  });

  const refresh = () => void qc.invalidateQueries({ queryKey: queryKeys.apps.projects });

  const scaleMutation = useMutation({
    mutationFn: ({ w, replicas }: { w: K8sWorkload; replicas: number }) =>
      k8sApi.scaleWorkload(w.kind, w.namespace, w.name, replicas),
    onSuccess: (_, { w, replicas }) => {
      toast.success(`${w.namespace}/${w.name} escalado para ${replicas}.`);
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao escalar.'),
  });

  const restartMutation = useMutation({
    mutationFn: (w: K8sWorkload) => k8sApi.restartWorkload(w.kind, w.namespace, w.name),
    onSuccess: (_, w) => {
      toast.success(`Rollout restart iniciado em ${w.namespace}/${w.name}.`);
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao reiniciar.'),
  });

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (projectsQuery.data?.projects ?? []).filter((p) => {
      if (onlyUnhealthy && p.healthy) return false;
      if (!q) return true;
      return (
        p.namespace.toLowerCase().includes(q) ||
        p.workloads.some((w) => w.name.toLowerCase().includes(q)) ||
        p.ingresses.some((i) => i.hosts.some((h) => h.toLowerCase().includes(q)))
      );
    });
  }, [projectsQuery.data?.projects, search, onlyUnhealthy]);

  const totals = projectsQuery.data?.totals;

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        title="Hub Projetos & CI/CD"
        description="Visão consolidada e automática de todos os namespaces de aplicação, rotas HTTPS e runners descobertos no K3s."
        actions={
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw className="h-3.5 w-3.5" /> Atualizar
          </Button>
        }
      />

      {/* KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">Projetos (Namespaces)</CardTitle>
          </CardHeader>
          <CardContent className="font-mono text-2xl font-bold tabular-nums">{totals?.projects ?? 0}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">Workloads</CardTitle>
          </CardHeader>
          <CardContent className="font-mono text-2xl font-bold tabular-nums">{totals?.workloads ?? 0}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">Pods Saudáveis</CardTitle>
          </CardHeader>
          <CardContent className="font-mono text-2xl font-bold tabular-nums">
            {totals?.runningPods ?? 0} / {totals?.totalPods ?? 0}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">Ingresses Expostos</CardTitle>
          </CardHeader>
          <CardContent className="font-mono text-2xl font-bold tabular-nums">{totals?.ingresses ?? 0}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">CI/CD Runners</CardTitle>
          </CardHeader>
          <CardContent className="font-mono text-2xl font-bold tabular-nums">{totals?.runners ?? 0}</CardContent>
        </Card>
      </div>

      {/* Filtro */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por namespace, serviço ou domínio..."
            className="pl-8 font-mono text-xs"
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Switch checked={onlyUnhealthy} onCheckedChange={setOnlyUnhealthy} />
          <span>Apenas com alertas</span>
        </label>
      </div>

      {/* Lista de Projetos Dinâmicos */}
      {projectsQuery.isError ? (
        <QueryErrorCard
          error={projectsQuery.error}
          title="Erro ao carregar projetos e namespaces"
          onRetry={() => void projectsQuery.refetch()}
          isRetrying={projectsQuery.isFetching}
        />
      ) : projectsQuery.isLoading ? (
        <Skeleton className="h-72 w-full" />
      ) : !projectsQuery.data?.connected ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Cluster K3s indisponível neste ambiente{projectsQuery.data?.error ? `: ${projectsQuery.data.error}` : ''}.
          </CardContent>
        </Card>
      ) : filteredProjects.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Nenhum namespace de aplicação encontrado para o filtro atual.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {filteredProjects.map((project) => (
            <Card key={project.namespace}>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Rocket className="h-4 w-4 text-primary" />
                      <CardTitle className="font-mono text-base">{project.namespace}</CardTitle>
                      <Badge variant={project.healthy ? 'success' : 'warning'}>
                        {project.healthy ? 'Saudável' : 'Atenção'}
                      </Badge>
                      {project.hasGitLabRunner && (
                        <Badge variant="outline" className="gap-1 font-mono text-[10px]">
                          <GitBranch className="h-3 w-3" /> GitLab Runner
                        </Badge>
                      )}
                    </div>
                    <CardDescription className="font-mono text-xs">
                      {project.workloads.length} workload(s) · {project.pods.length} pod(s) ·{' '}
                      {project.services.length} service(s) · {project.ingresses.length} ingress(es)
                    </CardDescription>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {project.ingresses.flatMap((ing) =>
                      ing.hosts.map((host) =>
                        !host || host.includes('*') ? (
                          <Badge
                            key={`${ing.name}-${host}`}
                            variant="outline"
                            className="h-7 gap-1 font-mono text-xs"
                          >
                            <Globe className="h-3 w-3" /> {host || '*'}
                          </Badge>
                        ) : (
                          <Button
                            key={`${ing.name}-${host}`}
                            size="sm"
                            variant="outline"
                            className="h-7 max-w-full font-mono text-xs"
                            asChild
                          >
                            <a href={`https://${host}`} target="_blank" rel="noopener noreferrer" className="max-w-full">
                              <Globe className="h-3 w-3 shrink-0" />
                              <span className="truncate">{host}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                            </a>
                          </Button>
                        ),
                      ),
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3">
                {/* Workloads */}
                {project.workloads.length > 0 && (
                  <div className="space-y-1.5">
                    {project.workloads.map((w) => {
                      const scalable = w.kind === 'deployment' || w.kind === 'statefulset';
                      return (
                        <div
                          key={`${w.kind}-${w.name}`}
                          className="flex flex-col gap-2 rounded-md border bg-muted/20 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <Box className="h-3.5 w-3.5 text-muted-foreground" />
                              <span className="font-mono text-xs font-semibold">{w.name}</span>
                              <Badge variant="outline" className="font-mono text-[10px] uppercase">
                                {w.kind}
                              </Badge>
                              <Badge
                                variant={
                                  w.desiredReplicas === 0
                                    ? 'secondary'
                                    : w.readyReplicas >= w.desiredReplicas
                                      ? 'success'
                                      : 'warning'
                                }
                                className="font-mono text-[10px]"
                              >
                                {w.readyReplicas}/{w.desiredReplicas}
                              </Badge>
                            </div>
                            <p className="truncate font-mono text-[11px] text-muted-foreground">
                              {w.containers.map((c) => c.image).join(' · ')}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {scalable && (
                              <div className="inline-flex items-center rounded border bg-background">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  disabled={w.desiredReplicas <= 0 || scaleMutation.isPending}
                                  onClick={() =>
                                    scaleMutation.mutate({ w, replicas: Math.max(0, w.desiredReplicas - 1) })
                                  }
                                >
                                  <Minus className="h-3 w-3" />
                                </Button>
                                <span className="px-1.5 font-mono text-xs tabular-nums">{w.desiredReplicas}</span>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  disabled={scaleMutation.isPending}
                                  onClick={() => scaleMutation.mutate({ w, replicas: w.desiredReplicas + 1 })}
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
                                disabled={restartMutation.isPending}
                                onClick={() => restartMutation.mutate(w)}
                              >
                                <RotateCw className="h-3 w-3" /> Restart
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" asChild>
                              <Link
                                to={`/k8s/yaml?kind=${YAML_KIND_MAP[w.kind]}&namespace=${encodeURIComponent(w.namespace)}&name=${encodeURIComponent(w.name)}`}
                              >
                                <FileCode2 className="h-3 w-3" />
                              </Link>
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Pods rápidos com Logs e Describe */}
                {project.pods.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {project.pods.map((pod) => (
                      <div
                        key={pod.name}
                        className="inline-flex items-center gap-2 rounded-md border px-2.5 py-1 font-mono text-[11px]"
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            pod.ready ? 'bg-emerald-500' : pod.phase === 'Pending' ? 'bg-amber-500' : 'bg-rose-500'
                          }`}
                        />
                        <span className="max-w-[200px] truncate" title={pod.name}>
                          {pod.name}
                        </span>
                        {(pod.cpuUsage || pod.memUsage) && (
                          <span className="text-muted-foreground">
                            {pod.cpuUsage ?? '—'} · {pod.memUsage ?? '—'}
                          </span>
                        )}
                        <button
                          type="button"
                          title="Logs ao vivo"
                          onClick={() => setLogsPod(pod)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <FileText className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          title="Describe"
                          onClick={() => setDescribePod(pod)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <Info className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <PodLogsDialog pod={logsPod} onClose={() => setLogsPod(null)} />
      <PodDescribeDialog pod={describePod} onClose={() => setDescribePod(null)} />
    </div>
  );
}
