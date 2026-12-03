import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AuditStatus } from '@vmcontrol/shared';
import { RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { auditApi } from '../api/audit.api';

export function AuditPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<AuditStatus | ''>('');
  const [elevatedFilter, setElevatedFilter] = useState<'true' | 'false' | ''>('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryParams = {
    page,
    pageSize,
    search: debouncedSearch,
    status: statusFilter,
    elevated: elevatedFilter,
  };

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: queryKeys.audit.list(queryParams),
    queryFn: () => auditApi.list(queryParams),
  });

  const hasFilters = Boolean(searchInput.trim() || statusFilter || elevatedFilter);

  const clearFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setStatusFilter('');
    setElevatedFilter('');
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        title="Auditoria de Segurança"
        description="Histórico de ações administrativas e elevações via PIN registradas no MongoDB Atlas."
        actions={
          <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        }
      />

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Eventos Recentes</CardTitle>
            <CardDescription>
              Origem dos dados: <span className="font-mono">{data?.source ?? '—'}</span>
            </CardDescription>
          </div>
          <Badge variant="outline" className="w-fit font-mono">
            {data?.total ?? 0} registros
          </Badge>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Buscar por usuário, ação, alvo ou IP..."
                aria-label="Buscar eventos de auditoria"
                className="h-8 pl-8 text-xs"
              />
            </div>

            <select
              aria-label="Filtrar por status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as AuditStatus | '');
                setPage(1);
              }}
              className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="">Status: Todos</option>
              <option value="success">Sucesso</option>
              <option value="denied">Negado</option>
              <option value="error">Erro</option>
            </select>

            <select
              aria-label="Filtrar por elevação PIN"
              value={elevatedFilter}
              onChange={(e) => {
                setElevatedFilter(e.target.value as 'true' | 'false' | '');
                setPage(1);
              }}
              className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="">Elevação: Todas</option>
              <option value="true">Somente com PIN</option>
              <option value="false">Sem PIN</option>
            </select>

            {hasFilters && (
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={clearFilters}>
                <X className="h-3.5 w-3.5" />
                Limpar
              </Button>
            )}
          </div>

          {isError ? (
            <QueryErrorCard
              error={error}
              title="Erro ao carregar auditoria"
              onRetry={() => void refetch()}
              isRetrying={isFetching}
            />
          ) : isLoading ? (
            <Skeleton className="h-48 w-full" />
          ) : !data?.items.length ? (
            <div className="py-12 text-center text-sm text-muted-foreground">
              {hasFilters
                ? 'Nenhum evento encontrado para os filtros aplicados.'
                : 'Nenhum evento de auditoria registrado ainda.'}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                      <th className="py-2.5 pr-4">Data</th>
                      <th className="py-2.5 pr-4">Usuário</th>
                      <th className="py-2.5 pr-4">
                        <span className="inline-flex items-center gap-1">
                          Ação
                          <InfoTip text="O ícone de escudo âmbar indica ações administrativas sensíveis que exigiram a confirmação do PIN pessoal." />
                        </span>
                      </th>
                      <th className="py-2.5 pr-4">Alvo</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y font-mono text-xs">
                    {data.items.map((entry) => (
                      <tr key={entry.id} className="hover:bg-muted/40">
                        <td className="whitespace-nowrap py-2.5 pr-4 text-muted-foreground">
                          {formatDateTime(entry.ts)}
                        </td>
                        <td className="py-2.5 pr-4">{entry.actorEmail}</td>
                        <td className="py-2.5 pr-4">
                          <span className="inline-flex items-center gap-1.5">
                            {entry.elevated && (
                              <ShieldAlert
                                className="h-3.5 w-3.5 text-amber-500"
                                aria-label="Ação elevada com PIN"
                              />
                            )}
                            {entry.action}
                          </span>
                        </td>
                        <td className="max-w-[280px] truncate py-2.5 pr-4 text-muted-foreground" title={entry.target ?? undefined}>
                          {entry.target ?? '—'}
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge
                            variant={
                              entry.status === 'success'
                                ? 'success'
                                : entry.status === 'denied'
                                  ? 'warning'
                                  : 'destructive'
                            }
                          >
                            {entry.status === 'success'
                              ? 'Sucesso'
                              : entry.status === 'denied'
                                ? 'Negado'
                                : 'Erro'}
                          </Badge>
                        </td>
                        <td className="py-2.5 text-right text-muted-foreground">{entry.ip}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <DataTablePagination
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                onPageChange={setPage}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setPage(1);
                }}
              />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
