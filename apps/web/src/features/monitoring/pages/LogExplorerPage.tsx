import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Box,
  Container,
  Download,
  FileText,
  Filter,
  RefreshCw,
  ScrollText,
  Search,
  Server,
  WrapText,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  UnifiedLogLevel,
  UnifiedLogQueryResponse,
  UnifiedLogSourceItem,
  UnifiedLogSourceType,
} from '@vmcontrol/shared';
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
import { triggerBlobDownload } from '@/core/utils/download';
import { cn } from '@/core/utils/cn';
import { formatDateTime } from '@/core/utils/format';
import { monitoringApi } from '../api/monitoring.api';

const SOURCE_TYPE_META: Record<
  UnifiedLogSourceType,
  { label: string; icon: typeof Server; badgeClass: string }
> = {
  systemd: {
    label: 'Systemd',
    icon: Server,
    badgeClass: 'border-sky-500/40 bg-sky-500/10 text-sky-500',
  },
  k8s: {
    label: 'K8s',
    icon: Box,
    badgeClass: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-400',
  },
  docker: {
    label: 'Docker',
    icon: Container,
    badgeClass: 'border-cyan-500/40 bg-cyan-500/10 text-cyan-400',
  },
  file: {
    label: 'Arquivo',
    icon: FileText,
    badgeClass: 'border-amber-500/40 bg-amber-500/10 text-amber-500',
  },
};

const LEVEL_BADGE_CLASSES: Record<UnifiedLogLevel, string> = {
  error: 'border-rose-500/40 bg-rose-500/15 text-rose-400',
  warn: 'border-amber-500/40 bg-amber-500/15 text-amber-400',
  info: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
  debug: 'border-zinc-500/40 bg-zinc-500/15 text-zinc-400',
  unknown: 'border-border bg-muted text-muted-foreground',
};

const ALL_LEVELS: UnifiedLogLevel[] = ['error', 'warn', 'info', 'debug', 'unknown'];

export function LogExplorerPage() {
  const sourcesQuery = useQuery({
    queryKey: queryKeys.monitoring.logSources,
    queryFn: monitoringApi.getLogSources,
  });

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceTypeFilter, setSourceTypeFilter] = useState<'all' | UnifiedLogSourceType>('all');
  const [sinceMinutes, setSinceMinutes] = useState<number>(60);
  const [selectedLevels, setSelectedLevels] = useState<UnifiedLogLevel[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [limit, setLimit] = useState(200);
  const [wrapLines, setWrapLines] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [result, setResult] = useState<UnifiedLogQueryResponse | null>(null);

  const queryMutation = useMutation({
    mutationFn: (override?: {
      sourceIds?: string[];
      levels?: UnifiedLogLevel[];
      sinceMinutes?: number;
    }) =>
      monitoringApi.queryLogs({
        sourceIds: override?.sourceIds ?? selectedIds,
        sinceMinutes: override?.sinceMinutes ?? sinceMinutes,
        levels:
          (override?.levels ?? selectedLevels).length > 0
            ? (override?.levels ?? selectedLevels)
            : undefined,
        search: searchTerm.trim() || undefined,
        useRegex,
        limit,
      }),
    onSuccess: (res) => setResult(res),
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao consultar logs unificados.'),
  });

  const autoInitializedRef = useRef(false);
  const queryPendingRef = useRef(false);
  queryPendingRef.current = queryMutation.isPending;

  // Auto-seleciona as 2 primeiras fontes apenas na carga inicial (nunca desfaz clique manual em "Limpar")
  useEffect(() => {
    const list = sourcesQuery.data?.sources ?? [];
    if (!autoInitializedRef.current && list.length > 0 && selectedIds.length === 0) {
      autoInitializedRef.current = true;
      const initial = list.slice(0, 2).map((s) => s.id);
      setSelectedIds(initial);
      queryMutation.mutate({ sourceIds: initial });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourcesQuery.data]);

  // Auto-refresh opcional (10s) usando ref atual para evitar closure obsoleta de isPending
  useEffect(() => {
    if (!autoRefresh || selectedIds.length === 0) return;
    const id = window.setInterval(() => {
      if (!queryPendingRef.current) {
        queryMutation.mutate(undefined);
      }
    }, 10_000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, selectedIds, sinceMinutes, selectedLevels, searchTerm, useRegex, limit]);

  const toggleSource = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 8) {
        toast.warning('Selecione no máximo 8 fontes simultâneas para proteger CPU/RAM da VM.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const toggleLevel = (lvl: UnifiedLogLevel) => {
    setSelectedLevels((prev) =>
      prev.includes(lvl) ? prev.filter((l) => l !== lvl) : [...prev, lvl],
    );
  };

  const filteredSources = useMemo(() => {
    const term = sourceSearch.trim().toLowerCase();
    return (sourcesQuery.data?.sources ?? []).filter((s) => {
      if (sourceTypeFilter !== 'all' && s.type !== sourceTypeFilter) return false;
      if (term && !s.label.toLowerCase().includes(term) && !s.detail.toLowerCase().includes(term)) {
        return false;
      }
      return true;
    });
  }, [sourcesQuery.data?.sources, sourceSearch, sourceTypeFilter]);

  const groupedSources = useMemo(() => {
    const map = new Map<string, UnifiedLogSourceItem[]>();
    for (const s of filteredSources) {
      const arr = map.get(s.group) ?? [];
      arr.push(s);
      map.set(s.group, arr);
    }
    return Array.from(map.entries());
  }, [filteredSources]);

  const applyPreset = (kind: 'infra' | 'k8s' | 'errors') => {
    const all = sourcesQuery.data?.sources ?? [];
    if (kind === 'infra') {
      const ids = all
        .filter((s) => s.type === 'systemd')
        .slice(0, 4)
        .map((s) => s.id);
      if (!ids.length) return toast.info('Nenhuma unit systemd disponível.');
      setSelectedIds(ids);
      setSelectedLevels([]);
      queryMutation.mutate({ sourceIds: ids, levels: [] });
    } else if (kind === 'k8s') {
      const ids = all
        .filter((s) => s.type === 'k8s')
        .slice(0, 6)
        .map((s) => s.id);
      if (!ids.length) return toast.info('Nenhum pod Kubernetes disponível.');
      setSelectedIds(ids);
      setSelectedLevels([]);
      queryMutation.mutate({ sourceIds: ids, levels: [] });
    } else {
      const ids = selectedIds.length > 0 ? selectedIds : all.slice(0, 5).map((s) => s.id);
      if (!ids.length) return;
      const lvls: UnifiedLogLevel[] = ['error', 'warn'];
      setSelectedIds(ids);
      setSelectedLevels(lvls);
      queryMutation.mutate({ sourceIds: ids, levels: lvls });
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      toast.warning('Selecione ao menos uma fonte de logs à esquerda.');
      return;
    }
    queryMutation.mutate(undefined);
  };

  const exportLogs = (format: 'log' | 'json') => {
    if (!result || result.entries.length === 0) {
      toast.info('Nenhum log filtrado para exportar.');
      return;
    }
    const content =
      format === 'json'
        ? JSON.stringify(result.entries, null, 2)
        : result.entries
            .map(
              (e) =>
                `${e.ts} [${e.level.toUpperCase()}] [${e.sourceType}:${e.sourceLabel}] ${e.message}`,
            )
            .join('\n');
    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    triggerBlobDownload(
      blob,
      `vmcontrol-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.${format}`,
    );
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Central de Logs Unificada"
        description="Correlacione logs de Systemd, Pods Kubernetes, Containers Docker e arquivos .log em uma única linha do tempo com filtro de severidade e busca Regex."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => applyPreset('errors')}>
              <Filter className="h-3.5 w-3.5 text-rose-500" /> Só Erros/Warns
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!result?.entries.length}
              onClick={() => exportLogs('log')}
            >
              <Download className="h-3.5 w-3.5" /> .log
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!result?.entries.length}
              onClick={() => exportLogs('json')}
            >
              <Download className="h-3.5 w-3.5" /> .json
            </Button>
          </div>
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
        {/* Seletor de Fontes */}
        <Card>
          <CardHeader className="space-y-2 pb-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <ScrollText className="h-4 w-4 text-primary" />
                Fontes ({selectedIds.length}/8)
              </CardTitle>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                disabled={sourcesQuery.isFetching}
                onClick={() => void sourcesQuery.refetch()}
                title="Redescobrir fontes"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', sourcesQuery.isFetching && 'animate-spin')} />
              </Button>
            </div>
            <Input
              value={sourceSearch}
              onChange={(e) => setSourceSearch(e.target.value)}
              placeholder="Filtrar serviço, pod ou arquivo..."
              className="h-8 text-xs"
            />
            <div className="flex flex-wrap gap-1">
              {(['all', 'systemd', 'k8s', 'docker', 'file'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setSourceTypeFilter(t)}
                  className={cn(
                    'rounded border px-2 py-0.5 text-[10px] font-medium transition-colors',
                    sourceTypeFilter === t
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t === 'all' ? 'Todos' : SOURCE_TYPE_META[t].label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1 pt-0.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[10px]"
                onClick={() => applyPreset('infra')}
              >
                Preset Infra
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[10px]"
                onClick={() => applyPreset('k8s')}
              >
                Preset K8s
              </Button>
              {selectedIds.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[10px] text-muted-foreground"
                  onClick={() => setSelectedIds([])}
                >
                  Limpar
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="max-h-[540px] space-y-3 overflow-auto pt-0">
            {sourcesQuery.isError ? (
              <QueryErrorCard
                error={sourcesQuery.error}
                title="Erro ao listar fontes"
                onRetry={() => void sourcesQuery.refetch()}
                isRetrying={sourcesQuery.isFetching}
              />
            ) : sourcesQuery.isLoading ? (
              <Skeleton className="h-64 w-full" />
            ) : groupedSources.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Nenhuma fonte encontrada para este filtro.
              </p>
            ) : (
              groupedSources.map(([group, items]) => (
                <div key={group} className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {group} ({items.length})
                  </div>
                  <div className="space-y-1">
                    {items.map((src) => {
                      const active = selectedIds.includes(src.id);
                      const Icon = SOURCE_TYPE_META[src.type].icon;
                      return (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => toggleSource(src.id)}
                          className={cn(
                            'flex w-full items-start gap-2 rounded-md border px-2 py-1.5 text-left text-xs transition-colors',
                            active
                              ? 'border-primary bg-primary/10'
                              : 'border-transparent bg-muted/20 hover:border-border hover:bg-muted/50',
                          )}
                        >
                          <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-mono text-[11px] font-medium">
                              {src.label}
                            </div>
                            <div className="truncate text-[10px] text-muted-foreground">
                              {src.detail}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Barra de Filtros + Stream Unificado */}
        <Card className="min-w-0">
          <CardHeader className="space-y-3 pb-3">
            <form onSubmit={handleSubmit} className="space-y-2.5">
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={
                      useRegex
                        ? 'Expressão regular (ex: timeout|ECONNREFUSED|50[0-9])'
                        : 'Buscar texto nos logs selecionados...'
                    }
                    className="h-9 pl-8 font-mono text-xs"
                  />
                </div>
                <select
                  aria-label="Janela de tempo"
                  value={sinceMinutes}
                  onChange={(e) => setSinceMinutes(Number(e.target.value))}
                  className="h-9 rounded-md border border-input bg-background px-2 font-mono text-xs"
                >
                  <option value={15}>Últimos 15m</option>
                  <option value={60}>Última 1h</option>
                  <option value={360}>Últimas 6h</option>
                  <option value={1440}>Últimas 24h</option>
                </select>
                <select
                  aria-label="Limite de linhas"
                  value={limit}
                  onChange={(e) => setLimit(Number(e.target.value))}
                  className="h-9 rounded-md border border-input bg-background px-2 font-mono text-xs"
                >
                  <option value={100}>100 linhas</option>
                  <option value={200}>200 linhas</option>
                  <option value={500}>500 linhas</option>
                </select>
                <Button
                  type="submit"
                  size="sm"
                  className="h-9"
                  disabled={queryMutation.isPending || selectedIds.length === 0}
                >
                  <RefreshCw
                    className={cn('h-3.5 w-3.5', queryMutation.isPending && 'animate-spin')}
                  />
                  Buscar
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  {ALL_LEVELS.map((lvl) => {
                    const active = selectedLevels.includes(lvl);
                    const count = result?.countsByLevel[lvl] ?? 0;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => toggleLevel(lvl)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase transition-opacity',
                          LEVEL_BADGE_CLASSES[lvl],
                          selectedLevels.length > 0 && !active && 'opacity-40',
                        )}
                      >
                        {lvl}
                        {result && <span>({count})</span>}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                  <label className="flex items-center gap-1.5">
                    <Switch checked={useRegex} onCheckedChange={setUseRegex} aria-label="Usar Regex" />
                    Regex
                  </label>
                  <label className="flex items-center gap-1.5">
                    <Switch
                      checked={autoRefresh}
                      onCheckedChange={setAutoRefresh}
                      aria-label="Auto-atualizar a cada 10s"
                    />
                    Auto (10s)
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant={wrapLines ? 'secondary' : 'outline'}
                    className="h-6 px-2 text-[10px]"
                    onClick={() => setWrapLines((w) => !w)}
                  >
                    <WrapText className="h-3 w-3" /> Quebra
                  </Button>
                </div>
              </div>
            </form>

            {result && result.sourceStats.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t pt-2">
                {result.sourceStats.map((st) => (
                  <Badge
                    key={st.sourceId}
                    variant={st.error ? 'destructive' : 'outline'}
                    className="font-mono text-[10px]"
                    title={st.error ?? `${st.count} linha(s)`}
                  >
                    {st.sourceLabel}: {st.error ? 'erro' : st.count}
                  </Badge>
                ))}
                {result.truncated && (
                  <Badge variant="warning" className="text-[10px]">
                    Truncado ({result.entries.length} exibidos)
                  </Badge>
                )}
              </div>
            )}
          </CardHeader>

          <CardContent>
            {!result && !queryMutation.isPending ? (
              <CardDescription className="py-12 text-center text-xs">
                Selecione uma ou mais fontes à esquerda e clique em <strong>Buscar</strong> para correlacionar os logs.
              </CardDescription>
            ) : queryMutation.isPending && !result ? (
              <Skeleton className="h-80 w-full" />
            ) : result && result.entries.length === 0 ? (
              <p className="py-12 text-center text-xs text-muted-foreground">
                Nenhuma entrada encontrada na janela e filtros atuais.
              </p>
            ) : (
              <div className="max-h-[560px] overflow-auto rounded-lg border bg-zinc-950 p-2 font-mono text-[11px] leading-relaxed text-zinc-200">
                {result?.entries.map((entry) => (
                  <div
                    key={entry.id}
                    className={cn(
                      'flex items-start gap-2 rounded px-1.5 py-0.5 hover:bg-white/5',
                      entry.level === 'error' && 'bg-rose-500/10',
                      entry.level === 'warn' && 'bg-amber-500/5',
                    )}
                  >
                    <span className="shrink-0 text-[10px] text-zinc-500">
                      {formatDateTime(entry.ts)}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 rounded border px-1 text-[9px] uppercase',
                        LEVEL_BADGE_CLASSES[entry.level],
                      )}
                    >
                      {entry.level}
                    </span>
                    <span
                      className={cn(
                        'max-w-[160px] shrink-0 truncate rounded border px-1 text-[9px]',
                        SOURCE_TYPE_META[entry.sourceType].badgeClass,
                      )}
                      title={`${entry.sourceType}: ${entry.sourceLabel}`}
                    >
                      {entry.sourceLabel}
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1',
                        wrapLines ? 'whitespace-pre-wrap break-all' : 'whitespace-pre',
                      )}
                    >
                      {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
