import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Play, RefreshCw, RotateCw, Search, Server, Square } from 'lucide-react';
import { toast } from 'sonner';
import type { SystemdAction } from '@vmcontrol/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { hostApi } from '../api/host.api';

export function ServicesPage() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('services');
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'active' | 'failed' | 'inactive'>('all');

  const [journalUnit, setJournalUnit] = useState('');
  const [debouncedJournalUnit, setDebouncedJournalUnit] = useState('');
  const [journalPriority, setJournalPriority] = useState<'all' | 'err' | 'warning' | 'info'>('all');
  const [journalLines, setJournalLines] = useState(200);

  useEffect(() => {
    const trimmed = journalUnit.trim();
    if (trimmed === debouncedJournalUnit) return;
    const timer = window.setTimeout(() => {
      setDebouncedJournalUnit(trimmed);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [journalUnit, debouncedJournalUnit]);

  const { data: units = [], isLoading, refetch, isFetching } = useQuery({
    queryKey: queryKeys.host.services,
    queryFn: hostApi.getServices,
  });

  const journalQuery = useQuery({
    queryKey: queryKeys.host.journal(debouncedJournalUnit, journalPriority, journalLines),
    queryFn: () =>
      hostApi.getJournal({
        unit: debouncedJournalUnit || undefined,
        priority: journalPriority,
        lines: journalLines,
      }),
    enabled: activeTab === 'journal',
  });

  const actionMutation = useMutation({
    mutationFn: ({ unit, action }: { unit: string; action: SystemdAction }) =>
      hostApi.serviceAction(unit, { action }),
    onSuccess: (_, vars) => {
      toast.success(`Ação "${vars.action}" executada em ${vars.unit}.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.services });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao controlar serviço.');
    },
  });

  const filteredUnits = useMemo(() => {
    const q = search.trim().toLowerCase();
    return units.filter((u) => {
      if (stateFilter !== 'all' && u.activeState !== stateFilter) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [units, search, stateFilter]);

  const openLogsForUnit = (unitName: string) => {
    setJournalUnit(unitName);
    setDebouncedJournalUnit(unitName.trim());
    setActiveTab('journal');
  };

  return (
    <div>
      <PageHeader
        title="Systemd & Journalctl"
        description="Gerencie serviços nativos do Ubuntu (k3s, ssh, cron, cloudflared) e inspecione logs do journald."
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="services" className="gap-1.5">
            <Server className="h-3.5 w-3.5" />
            Serviços ({units.length})
          </TabsTrigger>
          <TabsTrigger value="journal" className="gap-1.5">
            <FileText className="h-3.5 w-3.5" />
            Logs (journalctl)
          </TabsTrigger>
        </TabsList>

        <TabsContent value="services" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Buscar serviço (ex: k3s, ssh, cron)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'active', 'failed', 'inactive'] as const).map((st) => (
                <Button
                  key={st}
                  size="sm"
                  variant={stateFilter === st ? 'default' : 'outline'}
                  className="h-8 text-xs capitalize"
                  onClick={() => setStateFilter(st)}
                >
                  {st}
                </Button>
              ))}
              <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
                <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>

          <Card>
            <CardContent className="p-0">
              {isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-64 w-full" />
                </div>
              ) : filteredUnits.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Nenhum serviço systemd listado neste ambiente.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                        <th className="px-4 py-2.5">Serviço</th>
                        <th className="px-4 py-2.5">Estado</th>
                        <th className="px-4 py-2.5">Boot</th>
                        <th className="px-4 py-2.5">Descrição</th>
                        <th className="px-4 py-2.5 text-right">Ações (PIN)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filteredUnits.map((u) => (
                        <tr key={u.name} className="hover:bg-muted/30">
                          <td className="px-4 py-2.5 font-mono font-semibold">{u.name}</td>
                          <td className="px-4 py-2.5">
                            <Badge
                              variant={
                                u.activeState === 'active'
                                  ? 'success'
                                  : u.activeState === 'failed'
                                    ? 'destructive'
                                    : 'secondary'
                              }
                            >
                              {u.activeState} ({u.subState})
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-muted-foreground">
                            {u.enabledState ?? '—'}
                          </td>
                          <td className="max-w-sm truncate px-4 py-2.5 text-muted-foreground">
                            {u.description}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <div className="inline-flex gap-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2"
                                title="Ver logs no journalctl"
                                onClick={() => openLogsForUnit(u.name)}
                              >
                                <FileText className="h-3.5 w-3.5" />
                              </Button>
                              {u.activeState !== 'active' ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-emerald-500"
                                  title="Iniciar"
                                  disabled={actionMutation.isPending}
                                  onClick={() => actionMutation.mutate({ unit: u.name, action: 'start' })}
                                >
                                  <Play className="h-3.5 w-3.5" />
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-rose-500"
                                  title="Parar"
                                  disabled={actionMutation.isPending}
                                  onClick={() => actionMutation.mutate({ unit: u.name, action: 'stop' })}
                                >
                                  <Square className="h-3.5 w-3.5" />
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2"
                                title="Reiniciar"
                                disabled={actionMutation.isPending}
                                onClick={() => actionMutation.mutate({ unit: u.name, action: 'restart' })}
                              >
                                <RotateCw className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="journal" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Filtrar unit (ex: k3s.service, ssh.service) — vazio = tudo"
              value={journalUnit}
              onChange={(e) => setJournalUnit(e.target.value)}
              className="w-full font-mono text-xs sm:w-80"
            />
            <select
              value={journalPriority}
              onChange={(e) => setJournalPriority(e.target.value as typeof journalPriority)}
              className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="all">Todas severidades</option>
              <option value="err">Erros (err..emerg)</option>
              <option value="warning">Alertas (warning+)</option>
              <option value="info">Info+</option>
            </select>
            <select
              value={journalLines}
              onChange={(e) => setJournalLines(Number(e.target.value))}
              className="h-9 rounded-md border border-input bg-background px-2.5 font-mono text-xs"
            >
              <option value={100}>100 linhas</option>
              <option value={200}>200 linhas</option>
              <option value={500}>500 linhas</option>
            </select>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void journalQuery.refetch()}
              disabled={journalQuery.isFetching}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${journalQuery.isFetching ? 'animate-spin' : ''}`} />
              Atualizar
            </Button>
          </div>

          <Card className="overflow-hidden">
            <div className="max-h-[540px] overflow-auto bg-[#09090b] p-4 font-mono text-xs leading-relaxed">
              {journalQuery.isLoading ? (
                <p className="text-muted-foreground">Carregando logs...</p>
              ) : !journalQuery.data?.entries.length ? (
                <p className="text-muted-foreground">Nenhuma entrada de log encontrada.</p>
              ) : (
                journalQuery.data.entries.map((entry, idx) => (
                  <div key={`${entry.ts}-${idx}`} className="flex gap-2 border-b border-white/5 py-1">
                    <span className="shrink-0 text-zinc-500">{formatDateTime(entry.ts)}</span>
                    <span className="shrink-0 text-sky-400">[{entry.unit}]</span>
                    <span
                      className={
                        entry.priority !== null && entry.priority <= 3
                          ? 'text-rose-400'
                          : entry.priority === 4
                            ? 'text-amber-300'
                            : 'text-zinc-200'
                      }
                    >
                      {entry.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
