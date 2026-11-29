import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Container,
  FileText,
  Info,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  Search,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { DockerContainer, DockerContainerAction } from '@vmcontrol/shared';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { dockerApi } from '../api/docker.api';
import { DockerExecDialog } from '../components/DockerExecDialog';
import { DockerInspectDialog } from '../components/DockerInspectDialog';
import { DockerLogsDialog } from '../components/DockerLogsDialog';
import { DockerUnavailableCard } from '../components/DockerUnavailableCard';

export function DockerContainersPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const [search, setSearch] = useState('');
  const [logsTarget, setLogsTarget] = useState<DockerContainer | null>(null);
  const [execTarget, setExecTarget] = useState<DockerContainer | null>(null);
  const [inspectTarget, setInspectTarget] = useState<DockerContainer | null>(null);

  const overviewQuery = useQuery({
    queryKey: queryKeys.docker.overview,
    queryFn: dockerApi.getOverview,
    refetchInterval: 15_000,
  });

  const available = Boolean(overviewQuery.data?.available);

  const containersQuery = useQuery({
    queryKey: queryKeys.docker.containers,
    queryFn: dockerApi.getContainers,
    enabled: available,
    refetchInterval: 10_000,
  });

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
    void qc.invalidateQueries({ queryKey: queryKeys.docker.containers });
  };

  const actionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: DockerContainerAction }) =>
      dockerApi.containerAction(id, action),
    onSuccess: (_, { action }) => {
      toast.success(`Ação "${action}" executada com sucesso.`);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro na ação do container.'),
  });

  const removeMutation = useMutation({
    mutationFn: ({ id, force }: { id: string; force: boolean }) => dockerApi.removeContainer(id, force),
    onSuccess: () => {
      toast.success('Container removido.');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover container.'),
  });

  const pruneMutation = useMutation({
    mutationFn: () => dockerApi.prune('containers'),
    onSuccess: (res) => {
      toast.success(`Prune concluído (${formatBytes(res.reclaimedBytes)} liberados).`);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no prune.'),
  });

  const handleOpenExec = async (c: DockerContainer) => {
    if (!session?.sudoActive) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    setExecTarget(c);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (containersQuery.data ?? []).filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q) ||
        (c.composeProject ?? '').toLowerCase().includes(q),
    );
  }, [containersQuery.data, search]);

  const ov = overviewQuery.data;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Docker Containers"
        description="Gestão completa via Docker Engine API (/var/run/docker.sock): ciclo de vida, CPU/RAM, Inspect, Logs e Exec TTY."
        actions={
          <div className="flex items-center gap-2">
            {available && (
              <Button
                size="sm"
                variant="outline"
                disabled={pruneMutation.isPending}
                onClick={() => {
                  if (window.confirm('Remover todos os containers parados?')) pruneMutation.mutate();
                }}
              >
                <Sparkles className="h-3.5 w-3.5" /> Prune Parados (PIN)
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={refreshAll}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {overviewQuery.isLoading ? (
        <Skeleton className="h-44 w-full" />
      ) : !available ? (
        <DockerUnavailableCard overview={ov} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Containers Ativos</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-bold tabular-nums">
                {ov?.summary.containersRunning ?? 0} / {ov?.summary.containersTotal ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Stacks Compose</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-bold tabular-nums">
                {ov?.summary.stacksCount ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Imagens / Volumes</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-bold tabular-nums">
                {ov?.summary.imagesCount ?? 0} / {ov?.summary.volumesCount ?? 0}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground">Docker Engine</CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-sm font-semibold">
                v{ov?.serverVersion ?? '—'} ({ov?.arch ?? '—'})
              </CardContent>
            </Card>
          </div>

          <div className="relative max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar por nome, imagem ou stack..."
              className="pl-8 font-mono text-xs"
            />
          </div>

          <Card>
            <CardContent className="p-0">
              {containersQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-56 w-full" />
                </div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-14 text-sm text-muted-foreground">
                  <Container className="h-6 w-6 opacity-40" />
                  <p>Nenhum container encontrado.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                        <th className="px-4 py-2.5">Container / Imagem</th>
                        <th className="px-4 py-2.5">Estado</th>
                        <th className="px-4 py-2.5">CPU / RAM</th>
                        <th className="px-4 py-2.5">Portas</th>
                        <th className="px-4 py-2.5 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y font-mono tabular-nums">
                      {filtered.map((c) => {
                        const running = c.state === 'running';
                        const paused = c.state === 'paused';
                        const busy = actionMutation.isPending || removeMutation.isPending;
                        return (
                          <tr key={c.id} className="hover:bg-muted/30">
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold">{c.name}</span>
                                {c.composeProject && (
                                  <Badge variant="outline" className="text-[10px]">
                                    {c.composeProject}
                                  </Badge>
                                )}
                              </div>
                              <div className="max-w-xs truncate text-[11px] text-muted-foreground">{c.image}</div>
                            </td>
                            <td className="px-4 py-2.5">
                              <Badge
                                variant={
                                  running ? 'success' : paused ? 'warning' : 'secondary'
                                }
                              >
                                {c.state}
                              </Badge>
                              <div className="text-[10px] text-muted-foreground">{c.status}</div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                              {c.cpuPercent !== null ? `${c.cpuPercent}%` : '—'} ·{' '}
                              {c.memUsageBytes !== null ? formatBytes(c.memUsageBytes) : '—'}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap gap-1">
                                {c.ports
                                  .filter((p) => p.publicPort)
                                  .slice(0, 4)
                                  .map((p, idx) => (
                                    <Badge key={idx} variant="outline" className="text-[10px]">
                                      {p.publicPort}→{p.privatePort}/{p.type}
                                    </Badge>
                                  ))}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-right">
                              <div className="inline-flex items-center gap-0.5">
                                {!running && !paused && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-emerald-500"
                                    title="Iniciar (PIN)"
                                    disabled={busy}
                                    onClick={() => actionMutation.mutate({ id: c.id, action: 'start' })}
                                  >
                                    <Play className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                {paused && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-emerald-500"
                                    title="Retomar (PIN)"
                                    disabled={busy}
                                    onClick={() => actionMutation.mutate({ id: c.id, action: 'unpause' })}
                                  >
                                    <Play className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                {running && (
                                  <>
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7"
                                      title="Pausar (PIN)"
                                      disabled={busy}
                                      onClick={() => actionMutation.mutate({ id: c.id, action: 'pause' })}
                                    >
                                      <Pause className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7"
                                      title="Reiniciar (PIN)"
                                      disabled={busy}
                                      onClick={() => actionMutation.mutate({ id: c.id, action: 'restart' })}
                                    >
                                      <RotateCw className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="h-7 w-7 text-amber-500"
                                      title="Parar (PIN)"
                                      disabled={busy}
                                      onClick={() => actionMutation.mutate({ id: c.id, action: 'stop' })}
                                    >
                                      <Square className="h-3.5 w-3.5" />
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  title="Inspect"
                                  onClick={() => setInspectTarget(c)}
                                >
                                  <Info className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  title="Logs ao vivo"
                                  onClick={() => setLogsTarget(c)}
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                </Button>
                                {running && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7"
                                    title="Terminal Exec (PIN)"
                                    onClick={() => void handleOpenExec(c)}
                                  >
                                    <Terminal className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7 text-rose-500"
                                  title="Remover (PIN)"
                                  disabled={busy}
                                  onClick={() => {
                                    if (window.confirm(`Remover container "${c.name}"?`)) {
                                      removeMutation.mutate({ id: c.id, force: running });
                                    }
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <DockerLogsDialog container={logsTarget} onClose={() => setLogsTarget(null)} />
      <DockerExecDialog container={execTarget} onClose={() => setExecTarget(null)} />
      <DockerInspectDialog container={inspectTarget} onClose={() => setInspectTarget(null)} />
    </div>
  );
}
