import { lazy, Suspense, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Container,
  FileText,
  Info,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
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
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { dockerApi } from '../api/docker.api';
import { DockerInspectDialog } from '../components/DockerInspectDialog';
import { DockerLogsDialog } from '../components/DockerLogsDialog';
import { DockerUnavailableCard } from '../components/DockerUnavailableCard';

const DockerExecDialog = lazy(() =>
  import('../components/DockerExecDialog').then((m) => ({ default: m.DockerExecDialog })),
);

export function DockerContainersPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const [search, setSearch] = useState('');
  const [logsTarget, setLogsTarget] = useState<DockerContainer | null>(null);
  const [execTarget, setExecTarget] = useState<DockerContainer | null>(null);
  const [inspectTarget, setInspectTarget] = useState<DockerContainer | null>(null);

  // Create container dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [cName, setCName] = useState('');
  const [cImage, setCImage] = useState('');
  const [cPortsText, setCPortsText] = useState('');
  const [cEnvText, setCEnvText] = useState('');
  const [cVolumesText, setCVolumesText] = useState('');
  const [cNetwork, setCNetwork] = useState('');
  const [cRestart, setCRestart] = useState<'no' | 'always' | 'unless-stopped' | 'on-failure'>('unless-stopped');
  const [cStartNow, setCStartNow] = useState(true);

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

  const createContainerMutation = useMutation({
    mutationFn: () => {
      const ports = cPortsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [mapping, protoRaw] = line.split('/');
          const [hostStr, contStr] = (mapping ?? '').split(':');
          return {
            hostPort: Number(hostStr),
            containerPort: Number(contStr ?? hostStr),
            protocol: (protoRaw === 'udp' ? 'udp' : 'tcp') as 'tcp' | 'udp',
          };
        })
        .filter(
          (p) =>
            Number.isInteger(p.hostPort) &&
            p.hostPort > 0 &&
            p.hostPort <= 65535 &&
            Number.isInteger(p.containerPort) &&
            p.containerPort > 0 &&
            p.containerPort <= 65535,
        );

      const env = cEnvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && l.includes('='))
        .map((line) => {
          const idx = line.indexOf('=');
          return { key: line.slice(0, idx).trim(), value: line.slice(idx + 1) };
        })
        .filter((e) => e.key.length > 0);

      const volumes = cVolumesText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.includes(':'))
        .map((line) => {
          const idx = line.indexOf(':');
          return { source: line.slice(0, idx).trim(), target: line.slice(idx + 1).trim() };
        })
        .filter((v) => v.source.length > 0 && v.target.length > 0);

      return dockerApi.createContainer({
        name: cName.trim(),
        image: cImage.trim(),
        ports,
        env,
        volumes,
        network: cNetwork.trim() || undefined,
        restartPolicy: cRestart,
        startNow: cStartNow,
      });
    },
    onSuccess: (res) => {
      toast.success(`Container "${res.name}" criado${cStartNow ? ' e iniciado' : ''}.`);
      setCreateOpen(false);
      setCName('');
      setCImage('');
      setCPortsText('');
      setCEnvText('');
      setCVolumesText('');
      setCNetwork('');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar container.'),
  });

  const handleOpenExec = async (c: DockerContainer) => {
    if (!isSudoValid(session)) {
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

  const containersPagination = usePagination(filtered, {
    defaultPageSize: 20,
    resetKey: search,
  });

  const ov = overviewQuery.data;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Docker Containers"
        description="Gestão completa via Docker Engine API (/var/run/docker.sock): ciclo de vida, CPU/RAM, Inspect, Logs e Exec TTY."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {available && (
              <>
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> Novo Container (PIN)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pruneMutation.isPending}
                  onClick={async () => {
                    if (await confirm('Remover todos os containers parados?')) pruneMutation.mutate();
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" /> Prune Parados (PIN)
                </Button>
              </>
            )}
            <Button size="sm" variant="outline" onClick={refreshAll} aria-label="Atualizar containers Docker">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {overviewQuery.isError ? (
        <QueryErrorCard
          error={overviewQuery.error}
          title="Erro ao consultar Docker Engine"
          onRetry={() => void overviewQuery.refetch()}
          isRetrying={overviewQuery.isFetching}
        />
      ) : overviewQuery.isLoading ? (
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
              {containersQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={containersQuery.error}
                    title="Erro ao listar containers Docker"
                    onRetry={() => void containersQuery.refetch()}
                    isRetrying={containersQuery.isFetching}
                  />
                </div>
              ) : containersQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-56 w-full" />
                </div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-14 text-sm text-muted-foreground">
                  <Container className="h-6 w-6 opacity-40" />
                  <p>Nenhum container encontrado.</p>
                </div>
              ) : (
                <>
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
                        {containersPagination.pageItems.map((c) => {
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
                              <div className="inline-flex items-center gap-1">
                                {!running && !paused && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-emerald-500"
                                    title="Iniciar (PIN)"
                                    aria-label={`Iniciar container ${c.name}`}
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
                                    aria-label={`Retomar container ${c.name}`}
                                    disabled={busy}
                                    onClick={() => actionMutation.mutate({ id: c.id, action: 'unpause' })}
                                  >
                                    <Play className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                {running && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-amber-500"
                                    title="Parar (PIN)"
                                    aria-label={`Parar container ${c.name}`}
                                    disabled={busy}
                                    onClick={() => actionMutation.mutate({ id: c.id, action: 'stop' })}
                                  >
                                    <Square className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="h-7 w-7"
                                  title="Logs ao vivo"
                                  aria-label={`Ver logs de ${c.name}`}
                                  onClick={() => setLogsTarget(c)}
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                </Button>
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      size="icon"
                                      variant="outline"
                                      className="h-7 w-7"
                                      aria-label={`Mais ações para ${c.name}`}
                                      title="Mais ações"
                                    >
                                      <MoreHorizontal className="h-3.5 w-3.5" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end">
                                    {running && (
                                      <DropdownMenuItem onSelect={() => void handleOpenExec(c)}>
                                        <Terminal className="h-3.5 w-3.5" /> Terminal Exec (PIN)
                                      </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem onSelect={() => setInspectTarget(c)}>
                                      <Info className="h-3.5 w-3.5" /> Inspect JSON
                                    </DropdownMenuItem>
                                    {running && (
                                      <>
                                        <DropdownMenuItem
                                          disabled={busy}
                                          onSelect={() => actionMutation.mutate({ id: c.id, action: 'restart' })}
                                        >
                                          <RotateCw className="h-3.5 w-3.5" /> Reiniciar (PIN)
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          disabled={busy}
                                          onSelect={() => actionMutation.mutate({ id: c.id, action: 'pause' })}
                                        >
                                          <Pause className="h-3.5 w-3.5" /> Pausar (PIN)
                                        </DropdownMenuItem>
                                      </>
                                    )}
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      className="text-rose-500 focus:text-rose-500"
                                      disabled={busy}
                                      onSelect={() => {
                                        void (async () => {
                                          if (
                                            await confirm({
                                              title: `Remover container "${c.name}"?`,
                                              description: running
                                                ? 'O container está em execução e será encerrado à força.'
                                                : 'O container parado será removido permanentemente.',
                                              confirmLabel: 'Remover Container',
                                            })
                                          ) {
                                            removeMutation.mutate({ id: c.id, force: running });
                                          }
                                        })();
                                      }}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" /> Remover (PIN)
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={containersPagination.page}
                      pageSize={containersPagination.pageSize}
                      total={containersPagination.total}
                      onPageChange={containersPagination.setPage}
                      onPageSizeChange={containersPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <DockerLogsDialog container={logsTarget} onClose={() => setLogsTarget(null)} />
      {execTarget && (
        <Suspense fallback={null}>
          <DockerExecDialog container={execTarget} onClose={() => setExecTarget(null)} />
        </Suspense>
      )}
      <DockerInspectDialog container={inspectTarget} onClose={() => setInspectTarget(null)} />

      {/* Dialog Novo Container */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="flex max-h-[86vh] max-w-xl flex-col">
          <DialogHeader>
            <DialogTitle className="text-sm">Criar Container Docker (PIN)</DialogTitle>
            <DialogDescription className="text-xs">
              Cria e inicia um container via Docker Engine API (faz pull automático se a imagem não existir).
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 space-y-3 overflow-y-auto pr-1 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Nome do Container</label>
                <Input
                  value={cName}
                  onChange={(e) => setCName(e.target.value)}
                  placeholder="meu-servico"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Imagem</label>
                <Input
                  value={cImage}
                  onChange={(e) => setCImage(e.target.value)}
                  placeholder="nginx:alpine"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Política de Restart</label>
                <select
                  value={cRestart}
                  onChange={(e) => setCRestart(e.target.value as typeof cRestart)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                >
                  <option value="unless-stopped">unless-stopped</option>
                  <option value="always">always</option>
                  <option value="on-failure">on-failure</option>
                  <option value="no">no</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Rede (opcional)</label>
                <Input
                  value={cNetwork}
                  onChange={(e) => setCNetwork(e.target.value)}
                  placeholder="bridge"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Portas (host:container[/tcp|udp] por linha)</label>
              <textarea
                value={cPortsText}
                onChange={(e) => setCPortsText(e.target.value)}
                rows={2}
                placeholder={'8080:80\n8443:443/tcp'}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Volumes (origem:destino por linha)</label>
              <textarea
                value={cVolumesText}
                onChange={(e) => setCVolumesText(e.target.value)}
                rows={2}
                placeholder="meu-volume:/data"
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Variáveis de Ambiente (CHAVE=VALOR por linha)</label>
              <textarea
                value={cEnvText}
                onChange={(e) => setCEnvText(e.target.value)}
                rows={3}
                placeholder={'TZ=America/Sao_Paulo\nNODE_ENV=production'}
                className="w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
              />
            </div>
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <span>Iniciar container imediatamente após criar</span>
              <Switch checked={cStartNow} onCheckedChange={setCStartNow} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={!cName.trim() || !cImage.trim() || createContainerMutation.isPending}
              onClick={() => createContainerMutation.mutate()}
            >
              {createContainerMutation.isPending ? 'Criando...' : 'Criar Container (PIN)'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
