import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search, Skull, Square } from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { hostApi } from '../api/host.api';

type SortKey = 'cpu' | 'mem' | 'pid';

export function ProcessesPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('cpu');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: queryKeys.host.processes,
    queryFn: () => hostApi.getProcesses(200),
    refetchInterval: autoRefresh ? 5_000 : false,
  });

  const signalMutation = useMutation({
    mutationFn: ({ pid, signal }: { pid: number; signal: 'SIGTERM' | 'SIGKILL' }) =>
      hostApi.signalProcess(pid, { signal }),
    onSuccess: (_, vars) => {
      toast.success(`Sinal ${vars.signal} enviado ao PID ${vars.pid}.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.processes });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao enviar sinal.');
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data?.processes ?? []).filter(
      (p) =>
        !q ||
        p.command.toLowerCase().includes(q) ||
        p.user.toLowerCase().includes(q) ||
        String(p.pid).includes(q),
    );
    return [...list].sort((a, b) => {
      if (sortBy === 'mem') return b.rssBytes - a.rssBytes;
      if (sortBy === 'pid') return a.pid - b.pid;
      return b.cpuPercent - a.cpuPercent;
    });
  }, [data?.processes, search, sortBy]);

  const pagination = usePagination(filtered, {
    defaultPageSize: 25,
    resetKey: `${search}|${sortBy}`,
  });

  const handleSignal = async (pid: number, command: string, signal: 'SIGTERM' | 'SIGKILL') => {
    if (
      !(await confirm({
        title: `Enviar ${signal} para PID ${pid}?`,
        description: command.slice(0, 120),
        confirmLabel: `Enviar ${signal}`,
      }))
    ) {
      return;
    }
    signalMutation.mutate({ pid, signal });
  };

  return (
    <div>
      <PageHeader
        title="Processos (htop Web)"
        description="Inspeção em tempo real dos processos do Ubuntu com ordenação e envio de sinais (PIN)."
        actions={
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Switch checked={autoRefresh} onCheckedChange={setAutoRefresh} />
              Auto 5s
            </label>
            <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              Atualizar
            </Button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Filtrar por PID, usuário ou comando..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono">
            {data?.total ?? 0} total · {data?.running ?? 0} rodando
          </Badge>
          <div className="flex rounded-md border bg-card p-0.5">
            {(['cpu', 'mem', 'pid'] as SortKey[]).map((key) => (
              <Button
                key={key}
                size="sm"
                variant={sortBy === key ? 'default' : 'ghost'}
                className="h-7 px-2.5 text-xs uppercase"
                onClick={() => setSortBy(key)}
              >
                {key}
              </Button>
            ))}
          </div>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          {isError ? (
            <div className="p-4">
              <QueryErrorCard
                error={error}
                title="Erro ao carregar processos"
                onRetry={() => void refetch()}
                isRetrying={isFetching}
              />
            </div>
          ) : isLoading ? (
            <div className="p-5">
              <Skeleton className="h-64 w-full" />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                      <th className="px-4 py-2.5">PID</th>
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Estado</th>
                      <th className="px-4 py-2.5">CPU%</th>
                      <th className="px-4 py-2.5">RAM</th>
                      <th className="px-4 py-2.5">Tempo</th>
                      <th className="px-4 py-2.5">Comando</th>
                      <th className="px-4 py-2.5 text-right">Sinais</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-mono tabular-nums">
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-10 text-center font-sans text-sm text-muted-foreground">
                          Nenhum processo encontrado para o filtro atual.
                        </td>
                      </tr>
                    ) : (
                      pagination.pageItems.map((p) => (
                        <tr key={p.pid} className="hover:bg-muted/30">
                          <td className="px-4 py-2 font-semibold">{p.pid}</td>
                          <td className="px-4 py-2 text-muted-foreground">{p.user}</td>
                          <td className="px-4 py-2">
                            <Badge variant={p.state.startsWith('R') ? 'success' : 'secondary'}>
                              {p.state}
                            </Badge>
                          </td>
                          <td className="px-4 py-2">{p.cpuPercent.toFixed(1)}%</td>
                          <td className="whitespace-nowrap px-4 py-2">
                            {formatBytes(p.rssBytes)}{' '}
                            <span className="text-muted-foreground">({p.memPercent.toFixed(1)}%)</span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{p.elapsed}</td>
                          <td className="max-w-md truncate px-4 py-2" title={p.command}>
                            {p.command}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2 text-right">
                            <div className="inline-flex gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-amber-500 hover:text-amber-400"
                                title="SIGTERM (encerramento gracioso)"
                                aria-label={`Enviar SIGTERM ao PID ${p.pid}`}
                                disabled={p.pid <= 1 || signalMutation.isPending}
                                onClick={() => handleSignal(p.pid, p.command, 'SIGTERM')}
                              >
                                <Square className="h-3 w-3" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-rose-500 hover:text-rose-400"
                                title="SIGKILL (forçar encerramento)"
                                aria-label={`Enviar SIGKILL ao PID ${p.pid}`}
                                disabled={p.pid <= 1 || signalMutation.isPending}
                                onClick={() => handleSignal(p.pid, p.command, 'SIGKILL')}
                              >
                                <Skull className="h-3 w-3" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="px-4 pb-3">
                <DataTablePagination
                  page={pagination.page}
                  pageSize={pagination.pageSize}
                  total={pagination.total}
                  onPageChange={pagination.setPage}
                  onPageSizeChange={pagination.setPageSize}
                />
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
