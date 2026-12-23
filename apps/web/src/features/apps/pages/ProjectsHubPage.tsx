import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileCode2,
  FileText,
  GitBranch,
  Globe,
  Info,
  Minus,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import type { K8sPod, K8sWorkload, ProjectNamespaceSummary } from '@vmcontrol/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { RowActionMenu } from '@/components/shared/RowActionMenu';
import { EmptyText, FilterGroup } from '@/components/shared/sections';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusDot, type Tone } from '@/components/ui/status-dot';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { k8sApi } from '@/features/kubernetes/api/k8s.api';
import { PodDescribeDialog } from '@/features/kubernetes/components/PodDescribeDialog';
import { PodLogsDialog } from '@/features/kubernetes/components/PodLogsDialog';
import { useStartWorkload } from '@/features/kubernetes/start/StartWorkloadProvider';
import { appsApi } from '../api/apps.api';
import {
  countActivePods,
  countReadyPods,
  getLoosePods,
  getProjectHosts,
  getProjectState,
  getWorkloadPods,
  isRunner,
  matchesFilter,
  matchesSearch,
  shortImage,
  sortProjects,
  splitNamespace,
  sumMemoryMb,
  type ProjectFilter,
  type ProjectState,
} from '../lib/project-status';

const YAML_KIND_MAP: Record<K8sWorkload['kind'], string> = {
  deployment: 'Deployment',
  statefulset: 'StatefulSet',
  daemonset: 'DaemonSet',
  cronjob: 'CronJob',
};

const STATE_META: Record<ProjectState, { label: string; tone: Tone }> = {
  healthy: { label: 'Saudável', tone: 'ok' },
  attention: { label: 'Atenção', tone: 'warning' },
  down: { label: 'Fora do ar', tone: 'error' },
  stopped: { label: 'Parado', tone: 'off' },
  empty: { label: 'Vazio', tone: 'off' },
};

function podTone(pod: K8sPod): Tone {
  if (pod.phase === 'Succeeded') return 'off';
  if (pod.ready) return 'ok';
  if (pod.phase === 'Pending') return 'warning';
  return 'error';
}

function formatMem(mb: number): string {
  if (mb <= 0) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} Gi`;
  return `${Math.round(mb)} Mi`;
}

export function ProjectsHubPage() {
  const qc = useQueryClient();
  const { checkDependencies, checking } = useStartWorkload();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ProjectFilter>('all');
  const [envFilter, setEnvFilter] = useState<string>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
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

  const allProjects = useMemo(
    () => sortProjects(projectsQuery.data?.projects ?? []),
    [projectsQuery.data?.projects],
  );

  const availableEnvs = useMemo(() => {
    const envs = new Set<string>();
    for (const p of allProjects) {
      const { env } = splitNamespace(p.namespace);
      if (env) envs.add(env);
    }
    return [...envs].sort();
  }, [allProjects]);

  const counts = useMemo(() => {
    const out = { all: allProjects.length, online: 0, problem: 0, stopped: 0 };
    for (const p of allProjects) {
      const st = getProjectState(p);
      if (matchesFilter(st, 'online')) out.online++;
      if (matchesFilter(st, 'problem')) out.problem++;
      if (matchesFilter(st, 'stopped')) out.stopped++;
    }
    return out;
  }, [allProjects]);

  const filteredProjects = useMemo(
    () =>
      allProjects.filter((p) => {
        if (!matchesFilter(getProjectState(p), filter)) return false;
        if (envFilter !== 'all' && splitNamespace(p.namespace).env !== envFilter) return false;
        return matchesSearch(p, search);
      }),
    [allProjects, filter, envFilter, search],
  );

  const totals = projectsQuery.data?.totals;
  const activePodsTotal = useMemo(
    () => allProjects.reduce((sum, p) => sum + countActivePods(p), 0),
    [allProjects],
  );
  const readyPodsTotal = useMemo(
    () => allProjects.reduce((sum, p) => sum + countReadyPods(p), 0),
    [allProjects],
  );

  const toggle = (ns: string) =>
    setExpanded((prev) => ({ ...prev, [ns]: !prev[ns] }));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Hub Projetos & CI/CD"
        description="Visão consolidada dos namespaces de aplicação, rotas HTTPS, dependências e runners descobertos no K3s."
        actions={
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw className="h-3.5 w-3.5" /> Atualizar
          </Button>
        }
      />

      {/* KPI Strip compacta preservando identidade em cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: 'Projetos', value: totals?.projects ?? 0 },
          { label: 'Workloads', value: totals?.workloads ?? 0 },
          { label: 'Pods ativos', value: `${readyPodsTotal}/${activePodsTotal}` },
          { label: 'Domínios', value: totals?.ingresses ?? 0 },
          { label: 'Runners CI/CD', value: totals?.runners ?? 0 },
        ].map((kpi) => (
          <Card key={kpi.label}>
            <CardContent className="px-4 py-3">
              <div className="text-[11px] font-medium text-muted-foreground">{kpi.label}</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{kpi.value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Filtros hairline + busca + ambiente */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <FilterGroup<ProjectFilter>
            value={filter}
            onChange={setFilter}
            items={[
              { id: 'all', label: 'Todos', count: counts.all },
              { id: 'online', label: 'No ar', count: counts.online },
              { id: 'problem', label: 'Com problema', count: counts.problem },
              { id: 'stopped', label: 'Parados', count: counts.stopped },
            ]}
          />

          <div className="flex flex-wrap items-center gap-2">
            {availableEnvs.length > 0 && (
              <select
                aria-label="Filtrar por ambiente"
                value={envFilter}
                onChange={(e) => setEnvFilter(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2.5 font-mono text-xs"
              >
                <option value="all">Todos ambientes</option>
                {availableEnvs.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
            )}
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar namespace, serviço ou domínio..."
                aria-label="Filtrar projetos"
                className="h-8 pl-8 font-mono text-xs"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Lista flat expansível */}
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
            Cluster K3s indisponível neste ambiente
            {projectsQuery.data?.error ? `: ${projectsQuery.data.error}` : ''}.
          </CardContent>
        </Card>
      ) : filteredProjects.length === 0 ? (
        <Card>
          <CardContent>
            <EmptyText>Nenhum projeto encontrado para o filtro atual.</EmptyText>
          </CardContent>
        </Card>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          {filteredProjects.map((project) => (
            <ProjectRow
              key={project.namespace}
              project={project}
              isOpen={Boolean(expanded[project.namespace]) || getProjectState(project) === 'down'}
              onToggle={() => toggle(project.namespace)}
              onScale={(w, replicas) => void handleScale(w, replicas)}
              onRestart={(w) => void handleRestart(w)}
              onOpenLogs={setLogsPod}
              onOpenDescribe={setDescribePod}
              busy={scaleMutation.isPending || restartMutation.isPending || checking}
            />
          ))}
        </div>
      )}

      <PodLogsDialog pod={logsPod} onClose={() => setLogsPod(null)} />
      <PodDescribeDialog pod={describePod} onClose={() => setDescribePod(null)} />
    </div>
  );
}

interface ProjectRowProps {
  project: ProjectNamespaceSummary;
  isOpen: boolean;
  onToggle: () => void;
  onScale: (w: K8sWorkload, replicas: number) => void;
  onRestart: (w: K8sWorkload) => void;
  onOpenLogs: (pod: K8sPod) => void;
  onOpenDescribe: (pod: K8sPod) => void;
  busy: boolean;
}

function ProjectRow({
  project,
  isOpen,
  onToggle,
  onScale,
  onRestart,
  onOpenLogs,
  onOpenDescribe,
  busy,
}: ProjectRowProps) {
  const state = getProjectState(project);
  const meta = STATE_META[state];
  const { name, env } = splitNamespace(project.namespace);
  const hosts = getProjectHosts(project);
  const activePods = countActivePods(project);
  const readyPods = countReadyPods(project);
  const totalMemMb = sumMemoryMb(project.pods);
  const loosePods = getLoosePods(project);

  return (
    <div className="border-b border-border/70 last:border-b-0">
      <div className="flex flex-col gap-2 px-4 py-3 transition-colors hover:bg-muted/25 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={isOpen}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          {isOpen ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <StatusDot tone={meta.tone} title={meta.label} />
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate font-mono text-sm font-semibold">{name}</span>
            {env && (
              <Badge variant="outline" className="font-mono text-[10px] uppercase">
                {env}
              </Badge>
            )}
            {project.hasGitLabRunner && (
              <Badge variant="secondary" className="gap-1 font-mono text-[10px]">
                <GitBranch className="h-3 w-3" /> Runner
              </Badge>
            )}
            <span className="font-mono text-[11px] text-muted-foreground">{meta.label}</span>
          </div>
        </button>

        <div className="flex flex-wrap items-center justify-between gap-3 pl-6 sm:justify-end sm:pl-0">
          {hosts.length > 0 && (
            <a
              href={`https://${hosts[0]}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex max-w-[220px] items-center gap-1 truncate font-mono text-xs text-muted-foreground hover:text-foreground"
            >
              <Globe className="h-3 w-3 shrink-0" />
              <span className="truncate">{hosts[0]}</span>
              <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
            </a>
          )}
          <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-muted-foreground">
            <span title="Pods prontos / ativos">
              {readyPods}/{activePods} pods
            </span>
            <span className="hidden sm:inline" title="Memória em uso">
              {formatMem(totalMemMb)}
            </span>
          </div>
        </div>
      </div>

      {isOpen && (
        <div className="space-y-3 border-t border-border/50 bg-muted/15 px-4 py-3 sm:pl-10">
          {hosts.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {hosts.map((host) => (
                <a
                  key={host}
                  href={`https://${host}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex max-w-full items-center gap-1 rounded-md border bg-background px-2 py-0.5 font-mono text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <Globe className="h-3 w-3 shrink-0" />
                  <span className="truncate">{host}</span>
                  <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-60" />
                </a>
              ))}
            </div>
          )}

          {project.workloads.length > 0 && (
            <div className="divide-y divide-border/50 rounded-lg border bg-background/60">
              {project.workloads.map((w) => {
                const scalable = w.kind === 'deployment' || w.kind === 'statefulset';
                const wPods = getWorkloadPods(project, w);
                const firstPod = wPods[0];
                const memMb = sumMemoryMb(wPods);
                const runner = isRunner(w);
                return (
                  <div
                    key={`${w.kind}-${w.name}`}
                    className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusDot
                          tone={
                            w.desiredReplicas === 0
                              ? 'off'
                              : w.readyReplicas >= w.desiredReplicas
                                ? 'ok'
                                : w.readyReplicas > 0
                                  ? 'warning'
                                  : 'error'
                          }
                        />
                        <span className="truncate font-mono text-xs font-medium">{w.name}</span>
                        <span className="font-mono text-[10px] uppercase text-muted-foreground">
                          {w.kind}
                        </span>
                        {runner && (
                          <Badge variant="outline" className="font-mono text-[10px]">
                            CI/CD
                          </Badge>
                        )}
                      </div>
                      <p className="truncate font-mono text-[11px] text-muted-foreground">
                        {w.containers.map((c) => shortImage(c.image, w.name)).join(' · ')}
                        {memMb > 0 ? ` · ${formatMem(memMb)}` : ''}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
                      <span
                        className={cn(
                          'font-mono text-xs tabular-nums',
                          w.desiredReplicas === 0
                            ? 'text-muted-foreground'
                            : w.readyReplicas >= w.desiredReplicas
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400',
                        )}
                      >
                        {w.readyReplicas}/{w.desiredReplicas}
                      </span>

                      <RowActionMenu label={`Ações de ${w.name}`}>
                        {scalable && (
                          <>
                            <DropdownMenuItem
                              disabled={w.desiredReplicas <= 0 || busy}
                              onSelect={() => onScale(w, Math.max(0, w.desiredReplicas - 1))}
                            >
                              <Minus className="h-3.5 w-3.5" /> Reduzir réplica ({Math.max(0, w.desiredReplicas - 1)})
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={busy}
                              onSelect={() => onScale(w, w.desiredReplicas + 1)}
                            >
                              <Plus className="h-3.5 w-3.5" /> Escalar para {w.desiredReplicas + 1}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        )}
                        {firstPod && (
                          <>
                            <DropdownMenuItem onSelect={() => onOpenLogs(firstPod)}>
                              <FileText className="h-3.5 w-3.5" /> Logs ao vivo
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => onOpenDescribe(firstPod)}>
                              <Info className="h-3.5 w-3.5" /> Describe do pod
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        )}
                        {w.kind !== 'cronjob' && (
                          <DropdownMenuItem disabled={busy} onSelect={() => onRestart(w)}>
                            <RotateCw className="h-3.5 w-3.5" /> Reiniciar (rollout)
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem asChild>
                          <Link
                            to={`/k8s/yaml?kind=${YAML_KIND_MAP[w.kind]}&namespace=${encodeURIComponent(w.namespace)}&name=${encodeURIComponent(w.name)}`}
                          >
                            <FileCode2 className="h-3.5 w-3.5" /> Editar YAML
                          </Link>
                        </DropdownMenuItem>
                      </RowActionMenu>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {loosePods.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-muted-foreground">Pods avulsos</div>
              <div className="flex flex-wrap gap-1.5">
                {loosePods.map((pod) => (
                  <div
                    key={pod.name}
                    className="inline-flex items-center gap-1.5 rounded-md border bg-background/60 px-2 py-1 font-mono text-[11px]"
                  >
                    <StatusDot tone={podTone(pod)} />
                    <span className="max-w-[180px] truncate" title={pod.name}>
                      {pod.name}
                    </span>
                    <button
                      type="button"
                      title="Logs ao vivo"
                      onClick={() => onOpenLogs(pod)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <FileText className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      title="Describe"
                      onClick={() => onOpenDescribe(pod)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <Info className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {project.workloads.length === 0 && loosePods.length === 0 && (
            <EmptyText className="py-2">Namespace sem workloads ativos.</EmptyText>
          )}
        </div>
      )}
    </div>
  );
}
