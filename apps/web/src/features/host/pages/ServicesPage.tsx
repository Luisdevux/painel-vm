import { useEffect, useMemo, useRef, useState } from 'react';
import { oneDark } from '@codemirror/theme-one-dark';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import CodeMirror from '@uiw/react-codemirror';
import {
  FileCode2,
  FileText,
  Info,
  Play,
  Plus,
  Power,
  Radio,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  Server,
  Square,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { JournalEntry, SystemdAction, SystemdUnitDetails } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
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
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { hostApi } from '../api/host.api';

const NEW_UNIT_TEMPLATE = `[Unit]
Description=Meu Serviço Customizado
After=network-online.target

[Service]
Type=simple
User=seu-usuario
WorkingDirectory=/caminho/para/aplicacoes
ExecStart=/usr/bin/node /caminho/para/aplicacoes/app/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
`;

export function ServicesPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { theme } = useTheme();
  const [activeTab, setActiveTab] = useState('services');
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<'all' | 'active' | 'failed' | 'inactive'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'service' | 'timer'>('all');
  const [detailsUnit, setDetailsUnit] = useState<SystemdUnitDetails | null>(null);

  const [journalUnit, setJournalUnit] = useState('');
  const [debouncedJournalUnit, setDebouncedJournalUnit] = useState('');
  const [journalPriority, setJournalPriority] = useState<'all' | 'err' | 'warning' | 'info'>('all');
  const [journalLines, setJournalLines] = useState(200);
  const [liveJournal, setLiveJournal] = useState(false);
  const [liveEntries, setLiveEntries] = useState<JournalEntry[]>([]);
  const [liveConnected, setLiveConnected] = useState(false);
  const [autoScrollJournal, setAutoScrollJournal] = useState(true);
  const [journalTextFilter, setJournalTextFilter] = useState('');
  const journalEndRef = useRef<HTMLDivElement | null>(null);

  // Unit file editor dialog
  const [unitDialogOpen, setUnitDialogOpen] = useState(false);
  const [unitFileName, setUnitFileName] = useState('');
  const [unitFileContent, setUnitFileContent] = useState('');
  const [unitFileIsCustom, setUnitFileIsCustom] = useState(false);
  const [unitFileEditable, setUnitFileEditable] = useState(true);
  const [unitEnableNow, setUnitEnableNow] = useState(false);

  useEffect(() => {
    const trimmed = journalUnit.trim();
    if (trimmed === debouncedJournalUnit) return;
    const timer = window.setTimeout(() => {
      setDebouncedJournalUnit(trimmed);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [journalUnit, debouncedJournalUnit]);

  const { data: units = [], isLoading, isError, error, refetch, isFetching } = useQuery({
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
    enabled: activeTab === 'journal' && !liveJournal,
  });

  // WebSocket journalctl -f ao vivo
  useEffect(() => {
    if (activeTab !== 'journal' || !liveJournal) {
      setLiveConnected(false);
      return;
    }

    let active = true;
    setLiveEntries([]);
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({ priority: journalPriority, lines: String(Math.min(200, journalLines)) });
    if (debouncedJournalUnit) q.set('unit', debouncedJournalUnit);
    const ws = new WebSocket(`${proto}//${window.location.host}/api/host/journal/stream?${q.toString()}`);

    ws.onopen = () => {
      if (active) setLiveConnected(true);
    };
    ws.onmessage = (ev) => {
      if (!active) return;
      try {
        const msg = JSON.parse(String(ev.data)) as { type?: string; data?: JournalEntry; message?: string };
        if (msg.type === 'entry' && msg.data) {
          setLiveEntries((prev) => [...prev.slice(-499), msg.data!]);
        } else if (msg.type === 'error' && msg.message) {
          toast.error(msg.message);
        }
      } catch {
        // noop
      }
    };
    ws.onclose = () => {
      if (active) setLiveConnected(false);
    };
    ws.onerror = () => {
      if (active) setLiveConnected(false);
    };

    return () => {
      active = false;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    };
  }, [activeTab, liveJournal, debouncedJournalUnit, journalPriority, journalLines]);

  useEffect(() => {
    if (liveJournal && autoScrollJournal) {
      journalEndRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [liveEntries.length, liveJournal, autoScrollJournal]);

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

  const loadUnitDetailsMutation = useMutation({
    mutationFn: (unit: string) => hostApi.getUnitDetails(unit),
    onSuccess: (res) => setDetailsUnit(res),
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao inspecionar unit systemd.'),
  });

  const loadUnitFileMutation = useMutation({
    mutationFn: (unit: string) => hostApi.getUnitFile(unit),
    onSuccess: (res) => {
      setUnitFileName(res.name);
      setUnitFileContent(res.content);
      setUnitFileIsCustom(res.isCustom);
      setUnitFileEditable(res.editable);
      setUnitEnableNow(false);
      setUnitDialogOpen(true);
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao abrir arquivo da unit.'),
  });

  const saveUnitFileMutation = useMutation({
    mutationFn: () =>
      hostApi.saveUnitFile({
        name: unitFileName.trim(),
        content: unitFileContent,
        enableNow: unitEnableNow,
      }),
    onSuccess: (res) => {
      toast.success(`Unit ${res.name} salva em /etc/systemd/system/ e daemon-reload aplicado.`);
      setUnitDialogOpen(false);
      void qc.invalidateQueries({ queryKey: queryKeys.host.services });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar unit file.'),
  });

  const deleteUnitFileMutation = useMutation({
    mutationFn: (unit: string) => hostApi.deleteUnitFile(unit),
    onSuccess: (_, unit) => {
      toast.success(`Unit customizada ${unit} removida.`);
      setUnitDialogOpen(false);
      void qc.invalidateQueries({ queryKey: queryKeys.host.services });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir unit file.'),
  });

  const filteredUnits = useMemo(() => {
    const q = search.trim().toLowerCase();
    return units.filter((u) => {
      if (typeFilter !== 'all' && u.unitType !== typeFilter) return false;
      if (stateFilter !== 'all' && u.activeState !== stateFilter) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [units, search, stateFilter, typeFilter]);

  const unitsPagination = usePagination(filteredUnits, {
    defaultPageSize: 25,
    resetKey: `${search}|${stateFilter}|${typeFilter}`,
  });

  const openLogsForUnit = (unitName: string) => {
    setJournalUnit(unitName);
    setDebouncedJournalUnit(unitName.trim());
    setActiveTab('journal');
  };

  const openNewUnitDialog = () => {
    setUnitFileName('meu-servico.service');
    setUnitFileContent(NEW_UNIT_TEMPLATE);
    setUnitFileIsCustom(false);
    setUnitFileEditable(true);
    setUnitEnableNow(true);
    setUnitDialogOpen(true);
  };

  const displayedJournalEntries = useMemo(() => {
    const raw = liveJournal ? liveEntries : (journalQuery.data?.entries ?? []);
    const q = journalTextFilter.trim().toLowerCase();
    return q
      ? raw.filter((e) => e.message.toLowerCase().includes(q) || e.unit.toLowerCase().includes(q))
      : raw;
  }, [liveJournal, liveEntries, journalQuery.data?.entries, journalTextFilter]);

  return (
    <div>
      <PageHeader
        title="Systemd & Journalctl"
        description="Gerencie serviços nativos (start/stop/enable/unit files) e acompanhe logs ao vivo via journalctl -f."
        actions={
          <Button size="sm" onClick={openNewUnitDialog}>
            <Plus className="h-3.5 w-3.5" /> Nova Unit (.service / .timer)
          </Button>
        }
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
            {liveJournal && liveConnected && (
              <Badge variant="success" className="ml-1 h-4 px-1 text-[9px]">
                LIVE
              </Badge>
            )}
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
              <div className="flex items-center rounded-md border bg-card p-0.5">
                {(['all', 'service', 'timer'] as const).map((t) => (
                  <Button
                    key={t}
                    size="sm"
                    variant={typeFilter === t ? 'secondary' : 'ghost'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setTypeFilter(t)}
                  >
                    {t === 'all' ? 'Todos tipos' : t === 'service' ? '.service' : '.timer'}
                  </Button>
                ))}
              </div>
              <div className="flex items-center rounded-md border bg-card p-0.5">
                {(['all', 'active', 'failed', 'inactive'] as const).map((st) => (
                  <Button
                    key={st}
                    size="sm"
                    variant={stateFilter === st ? 'default' : 'ghost'}
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setStateFilter(st)}
                  >
                    {st === 'all'
                      ? 'Todos'
                      : st === 'active'
                        ? 'Ativos'
                        : st === 'failed'
                          ? 'Falhos'
                          : 'Inativos'}
                  </Button>
                ))}
              </div>
              <Button
                size="sm"
                variant="outline"
                aria-label="Atualizar lista de serviços"
                onClick={() => void refetch()}
                disabled={isFetching}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </div>

          <Card>
            <CardContent className="p-0">
              {isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={error}
                    title="Erro ao listar serviços systemd"
                    onRetry={() => void refetch()}
                    isRetrying={isFetching}
                  />
                </div>
              ) : isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-64 w-full" />
                </div>
              ) : filteredUnits.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Nenhum serviço systemd listado neste ambiente.
                </p>
              ) : (
                <>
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
                        {unitsPagination.pageItems.map((u) => {
                        const isEnabled = u.enabledState === 'enabled';
                        return (
                          <tr key={u.name} className="hover:bg-muted/30">
                            <td className="px-4 py-2.5 font-mono font-semibold">
                              <div className="flex items-center gap-1.5">
                                <span>{u.name}</span>
                                {u.unitType === 'timer' && (
                                  <Badge variant="info" className="text-[10px]">
                                    timer
                                  </Badge>
                                )}
                              </div>
                            </td>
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
                                  title="Detalhes (PID, RAM, próxima execução)"
                                  aria-label={`Ver detalhes de ${u.name}`}
                                  disabled={loadUnitDetailsMutation.isPending}
                                  onClick={() => loadUnitDetailsMutation.mutate(u.name)}
                                >
                                  <Info className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2"
                                  title="Ver logs no journalctl"
                                  aria-label={`Ver logs de ${u.name}`}
                                  onClick={() => openLogsForUnit(u.name)}
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2"
                                  title="Ver / Editar unit file"
                                  aria-label={`Abrir unit file de ${u.name}`}
                                  disabled={loadUnitFileMutation.isPending}
                                  onClick={() => loadUnitFileMutation.mutate(u.name)}
                                >
                                  <FileCode2 className="h-3.5 w-3.5" />
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className={`h-7 px-2 ${isEnabled ? 'text-sky-400' : 'text-muted-foreground'}`}
                                  title={isEnabled ? 'Desabilitar no boot (disable)' : 'Habilitar no boot (enable)'}
                                  aria-label={isEnabled ? `Desabilitar ${u.name} no boot` : `Habilitar ${u.name} no boot`}
                                  disabled={actionMutation.isPending}
                                  onClick={async () => {
                                    const nextAction: SystemdAction = isEnabled ? 'disable' : 'enable';
                                    if (
                                      nextAction === 'disable' &&
                                      !(await confirm(`Desabilitar inicialização automática de "${u.name}" no boot?`))
                                    ) {
                                      return;
                                    }
                                    actionMutation.mutate({
                                      unit: u.name,
                                      action: nextAction,
                                    });
                                  }}
                                >
                                  <Power className="h-3.5 w-3.5" />
                                </Button>
                                {u.activeState !== 'active' ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-emerald-500"
                                    title="Iniciar"
                                    aria-label={`Iniciar ${u.name}`}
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
                                    aria-label={`Parar ${u.name}`}
                                    disabled={actionMutation.isPending}
                                    onClick={async () => {
                                      if (await confirm(`Parar o serviço systemd "${u.name}"?`)) {
                                        actionMutation.mutate({ unit: u.name, action: 'stop' });
                                      }
                                    }}
                                  >
                                    <Square className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2"
                                  title="Reiniciar"
                                  aria-label={`Reiniciar ${u.name}`}
                                  disabled={actionMutation.isPending}
                                  onClick={async () => {
                                    if (await confirm(`Reiniciar o serviço systemd "${u.name}"?`)) {
                                      actionMutation.mutate({ unit: u.name, action: 'restart' });
                                    }
                                  }}
                                >
                                  <RotateCw className="h-3.5 w-3.5" />
                                </Button>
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
                      page={unitsPagination.page}
                      pageSize={unitsPagination.pageSize}
                      total={unitsPagination.total}
                      onPageChange={unitsPagination.setPage}
                      onPageSizeChange={unitsPagination.setPageSize}
                    />
                  </div>
                </>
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
            <Input
              placeholder="Filtrar texto nos logs..."
              value={journalTextFilter}
              onChange={(e) => setJournalTextFilter(e.target.value)}
              className="w-full font-mono text-xs sm:w-56"
            />
            <label className="flex cursor-pointer items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs">
              <Switch checked={liveJournal} onCheckedChange={setLiveJournal} />
              <Radio className={`h-3.5 w-3.5 ${liveConnected ? 'animate-pulse text-emerald-500' : 'text-muted-foreground'}`} />
              <span className="font-mono">Ao vivo (-f)</span>
            </label>
            {liveJournal && (
              <label className="flex cursor-pointer items-center gap-1.5 rounded-md border bg-card px-2.5 py-1.5 text-xs">
                <Switch checked={autoScrollJournal} onCheckedChange={setAutoScrollJournal} />
                <span className="font-mono">Auto-scroll</span>
              </label>
            )}
            {!liveJournal && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void journalQuery.refetch()}
                disabled={journalQuery.isFetching}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${journalQuery.isFetching ? 'animate-spin' : ''}`} />
                Atualizar
              </Button>
            )}
          </div>

          <Card className="overflow-hidden">
            {!liveJournal && journalQuery.isError ? (
              <div className="p-4">
                <QueryErrorCard
                  error={journalQuery.error}
                  title="Erro ao consultar journalctl"
                  onRetry={() => void journalQuery.refetch()}
                  isRetrying={journalQuery.isFetching}
                />
              </div>
            ) : (
            <div className="max-h-[540px] overflow-auto bg-[#09090b] p-4 font-mono text-xs leading-relaxed">
              {!liveJournal && journalQuery.isLoading ? (
                <p className="text-muted-foreground">Carregando logs...</p>
              ) : displayedJournalEntries.length === 0 ? (
                <p className="text-muted-foreground">
                  {liveJournal ? 'Aguardando novas entradas do journald...' : 'Nenhuma entrada de log encontrada.'}
                </p>
              ) : (
                displayedJournalEntries.map((entry, idx) => (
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
              <div ref={journalEndRef} />
            </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      {/* Dialog Detalhes da Unit (systemctl show) */}
      <Dialog open={Boolean(detailsUnit)} onOpenChange={(o) => { if (!o) setDetailsUnit(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">{detailsUnit?.name}</DialogTitle>
            <DialogDescription className="text-xs">
              Propriedades ao vivo via <code>systemctl show</code>.
            </DialogDescription>
          </DialogHeader>
          {detailsUnit && (
            <div className="space-y-2 font-mono text-xs">
              {[
                { label: 'Estado', val: `${detailsUnit.activeState} (${detailsUnit.subState})` },
                { label: 'PID Principal', val: detailsUnit.mainPid ? String(detailsUnit.mainPid) : '—' },
                {
                  label: 'Memória Atual',
                  val: detailsUnit.memoryCurrentBytes ? formatBytes(detailsUnit.memoryCurrentBytes) : '—',
                },
                { label: 'Ativo desde', val: detailsUnit.activeEnterTimestamp ?? '—' },
                ...(detailsUnit.nextElapseTimestamp
                  ? [{ label: 'Próxima execução (timer)', val: detailsUnit.nextElapseTimestamp }]
                  : []),
                ...(detailsUnit.lastTriggerTimestamp
                  ? [{ label: 'Último disparo', val: detailsUnit.lastTriggerTimestamp }]
                  : []),
                { label: 'Arquivo da Unit', val: detailsUnit.fragmentPath ?? '—' },
              ].map((item) => (
                <div key={item.label} className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2">
                  <span className="text-muted-foreground">{item.label}</span>
                  <span className="break-all font-medium text-foreground">{item.val}</span>
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDetailsUnit(null)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Editor de Unit File */}
      <Dialog open={unitDialogOpen} onOpenChange={setUnitDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">
              Editor de Unit Systemd — /etc/systemd/system/
            </DialogTitle>
            <DialogDescription>
              Crie ou edite arquivos .service / .timer com daemon-reload automático (exige PIN).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              value={unitFileName}
              onChange={(e) => setUnitFileName(e.target.value)}
              disabled={!unitFileEditable}
              placeholder="nome-do-servico.service"
              className="font-mono text-xs"
            />
            <div className="overflow-hidden rounded-md border border-input">
              <CodeMirror
                value={unitFileContent}
                height="320px"
                theme={theme === 'dark' ? oneDark : 'light'}
                editable={unitFileEditable}
                onChange={setUnitFileContent}
                className="text-xs"
              />
            </div>
            {unitFileEditable && (
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <Switch checked={unitEnableNow} onCheckedChange={setUnitEnableNow} />
                <span>Executar systemctl enable --now ao salvar</span>
              </label>
            )}
          </div>
          <DialogFooter className="flex justify-between sm:justify-between">
            <div>
              {unitFileIsCustom && unitFileEditable && (
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={deleteUnitFileMutation.isPending}
                  onClick={async () => {
                    if (await confirm(`Desabilitar e excluir ${unitFileName}?`)) {
                      deleteUnitFileMutation.mutate(unitFileName);
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Excluir Unit
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setUnitDialogOpen(false)}>
                Fechar
              </Button>
              {unitFileEditable && (
                <Button
                  disabled={saveUnitFileMutation.isPending || !unitFileName.trim()}
                  onClick={() => saveUnitFileMutation.mutate()}
                >
                  <Save className="h-3.5 w-3.5" /> Salvar Unit (PIN)
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
