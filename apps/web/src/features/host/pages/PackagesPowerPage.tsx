import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Container,
  Download,
  Loader2,
  Package,
  Power,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { hostApi } from '../api/host.api';

export function PackagesPowerPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();

  // APT stream state
  const [aptStreaming, setAptStreaming] = useState(false);
  const [aptLog, setAptLog] = useState<string>('');
  const wsRef = useRef<WebSocket | null>(null);
  const aptLogRef = useRef<HTMLPreElement | null>(null);
  const mountedRef = useRef(true);
  const [upgradableFilter, setUpgradableFilter] = useState('');
  const [pkgSearch, setPkgSearch] = useState('');
  const [pkgQueryTerm, setPkgQueryTerm] = useState('');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const ws = wsRef.current;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
        wsRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const el = aptLogRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [aptLog]);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: queryKeys.host.packages,
    queryFn: hostApi.getPackages,
  });

  const searchQuery = useQuery({
    queryKey: ['host', 'packages', 'search', pkgQueryTerm],
    queryFn: () => hostApi.searchPackages(pkgQueryTerm),
    enabled: pkgQueryTerm.length >= 2,
  });

  const runAptStream = async (
    action: 'update' | 'upgrade' | 'autoremove' | 'clean' | 'fix-broken' | 'install' | 'remove' | 'install-docker',
    packages?: string[],
  ) => {
    if (aptStreaming) return;
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }

    setAptStreaming(true);
    setAptLog(`==> Iniciando ${action}${packages?.length ? ` (${packages.join(', ')})` : ''}...\n`);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({ action });
    if (packages?.length) q.set('packages', packages.join(','));
    const ws = new WebSocket(`${proto}//${window.location.host}/api/host/packages/stream?${q.toString()}`);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      if (!mountedRef.current) return;
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          data?: string;
          message?: string;
          ok?: boolean;
        };
        if (msg.type === 'output' && msg.data) {
          setAptLog((prev) => `${prev}${msg.data}`);
        } else if (msg.type === 'error') {
          setAptLog((prev) => `${prev}\n[ERRO] ${msg.message ?? 'Falha APT'}\n`);
          toast.error(msg.message ?? 'Erro na operação APT.');
          setAptStreaming(false);
        } else if (msg.type === 'exit') {
          setAptStreaming(false);
          if (msg.ok) {
            toast.success(`Operação APT (${action}) concluída com sucesso.`);
          } else {
            toast.error(`Operação APT (${action}) finalizou com erro.`);
          }
          void qc.invalidateQueries({ queryKey: queryKeys.host.packages });
          void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
          if (pkgQueryTerm.length >= 2) {
            void qc.invalidateQueries({ queryKey: ['host', 'packages', 'search', pkgQueryTerm] });
          }
        }
      } catch {
        // noop
      }
    };
    ws.onerror = () => {
      if (!mountedRef.current) return;
      setAptStreaming(false);
      toast.error('Conexão WebSocket APT interrompida.');
    };
    ws.onclose = () => {
      wsRef.current = null;
      if (mountedRef.current) setAptStreaming(false);
    };
  };

  const filteredUpgradable = useMemo(() => {
    const q = upgradableFilter.trim().toLowerCase();
    return (data?.packages ?? []).filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.repo.toLowerCase().includes(q),
    );
  }, [data?.packages, upgradableFilter]);
  const upgradablePagination = usePagination(filteredUpgradable, {
    defaultPageSize: 20,
    resetKey: upgradableFilter,
  });

  const searchResultsPagination = usePagination(searchQuery.data ?? [], {
    defaultPageSize: 20,
    resetKey: pkgQueryTerm,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Pacotes APT (Ubuntu)"
        description="Atualizações de segurança com stream em tempo real via WebSocket, reparo de dependências (-f) e busca/instalação de pacotes."
        actions={
          <Button size="sm" variant="outline" asChild>
            <Link to="/host/system">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Sistema &amp; Energia
            </Link>
          </Button>
        }
      />

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Package className="h-4 w-4" />
              Atualizações APT ({data?.upgradableCount ?? 0} pendentes)
              <InfoTip text="'apt update' apenas baixa a lista mais recente de pacotes; 'apt upgrade' instala as atualizações; 'Corrigir (-f)' repara dependências quebradas." />
            </CardTitle>
            <CardDescription>
              {data?.securityCount
                ? `${data.securityCount} pacote(s) marcados como atualização de segurança.`
                : 'Execução em tempo real via WebSocket (sem timeout HTTP). Exige PIN.'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} /> Checar
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={aptStreaming}
              onClick={() => void runAptStream('update')}
            >
              apt update
            </Button>
            <Button size="sm" disabled={aptStreaming} onClick={() => void runAptStream('upgrade')}>
              {aptStreaming ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              apt upgrade
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={aptStreaming}
              onClick={() => void runAptStream('autoremove')}
            >
              <Trash2 className="h-3.5 w-3.5" /> autoremove
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={aptStreaming}
              onClick={() => void runAptStream('fix-broken')}
              title="Executa apt-get -f install para reparar dependências quebradas"
            >
              Corrigir (-f)
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={aptStreaming}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Instalar Docker Engine nesta VM?',
                    description: 'Executa apt-get install docker.io docker-compose-v2.',
                    confirmLabel: 'Instalar Docker',
                    variant: 'default',
                  })
                ) {
                  void runAptStream('install-docker');
                }
              }}
            >
              <Container className="h-3.5 w-3.5" /> Instalar Docker
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {data?.rebootRequired && (
            <div className="flex flex-col gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <strong>Reinicialização recomendada (/var/run/reboot-required):</strong> atualizações de kernel ou
                bibliotecas críticas exigem reboot para entrar em vigor
                {data.rebootRequiredPackages.length > 0 && (
                  <span className="ml-1 font-mono">
                    ({data.rebootRequiredPackages.slice(0, 5).join(', ')}
                    {data.rebootRequiredPackages.length > 5 ? '...' : ''})
                  </span>
                )}
                .
              </div>
              <Button size="sm" variant="outline" className="h-7 w-fit shrink-0 text-xs" asChild>
                <Link to="/host/system">
                  <Power className="h-3 w-3" /> Ir para Reinicialização
                </Link>
              </Button>
            </div>
          )}

          {isError ? (
            <QueryErrorCard
              error={error}
              title="Erro ao consultar atualizações APT"
              onRetry={() => void refetch()}
              isRetrying={isFetching}
            />
          ) : isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !data?.packages.length ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Nenhuma atualização pendente detectada (rode <code className="font-mono">apt update</code> para sincronizar
              índices).
            </p>
          ) : (
            <div className="space-y-2">
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={upgradableFilter}
                  onChange={(e) => setUpgradableFilter(e.target.value)}
                  placeholder="Filtrar pacotes atualizáveis..."
                  aria-label="Filtrar pacotes atualizáveis"
                  className="h-8 pl-8 font-mono text-xs"
                />
              </div>
              {!filteredUpgradable.length ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  Nenhum pacote pendente corresponde ao filtro.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-left font-mono text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 text-muted-foreground">
                          <th className="px-3 py-2">Pacote</th>
                          <th className="px-3 py-2">Atual</th>
                          <th className="px-3 py-2">Disponível</th>
                          <th className="px-3 py-2">Canal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {upgradablePagination.pageItems.map((pkg) => (
                          <tr key={pkg.name}>
                            <td className="px-3 py-2 font-semibold">
                              {pkg.name} {pkg.isSecurity && <Badge variant="warning">security</Badge>}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">{pkg.currentVersion}</td>
                            <td className="px-3 py-2 text-emerald-500">{pkg.newVersion}</td>
                            <td className="px-3 py-2 text-muted-foreground">{pkg.repo}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <DataTablePagination
                    page={upgradablePagination.page}
                    pageSize={upgradablePagination.pageSize}
                    total={upgradablePagination.total}
                    onPageChange={upgradablePagination.setPage}
                    onPageSizeChange={upgradablePagination.setPageSize}
                    hideWhenSinglePage
                  />
                </>
              )}
            </div>
          )}

          {/* Busca e Instalação sob demanda */}
          <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
            <div className="text-xs font-semibold">Buscar &amp; Instalar / Remover Pacotes Ubuntu (APT)</div>
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (pkgSearch.trim().length >= 2) setPkgQueryTerm(pkgSearch.trim());
              }}
            >
              <Input
                value={pkgSearch}
                onChange={(e) => setPkgSearch(e.target.value)}
                placeholder="Buscar pacote (ex: fail2ban, htop, jq, sqlite3, nginx)..."
                className="min-w-[200px] flex-1 font-mono text-xs"
              />
              <Button type="submit" size="sm" variant="outline" disabled={pkgSearch.trim().length < 2}>
                <Search className="h-3.5 w-3.5" /> Buscar
              </Button>
            </form>

            {searchQuery.isError && (
              <QueryErrorCard
                error={searchQuery.error}
                title="Erro na busca de pacotes APT"
                onRetry={() => void searchQuery.refetch()}
                isRetrying={searchQuery.isFetching}
              />
            )}
            {searchQuery.isLoading && <Skeleton className="h-24 w-full" />}
            {searchQuery.data && (
              <div className="space-y-2">
                {searchQuery.data.length === 0 ? (
                  <p className="py-3 text-center text-xs text-muted-foreground">Nenhum pacote encontrado.</p>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      {searchResultsPagination.pageItems.map((item) => (
                        <div
                          key={item.name}
                          className="flex items-center justify-between gap-2 rounded border bg-background px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 font-mono">
                              <span className="truncate font-semibold">{item.name}</span>
                              {item.installed && <Badge variant="success">instalado</Badge>}
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">{item.description}</div>
                          </div>
                          {item.installed ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 shrink-0 px-2 text-xs text-rose-500"
                              disabled={aptStreaming}
                              onClick={async () => {
                                if (await confirm(`Remover pacote "${item.name}"?`)) {
                                  void runAptStream('remove', [item.name]);
                                }
                              }}
                            >
                              Remover
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 shrink-0 px-2 text-xs"
                              disabled={aptStreaming}
                              onClick={() => void runAptStream('install', [item.name])}
                            >
                              <Download className="h-3 w-3" /> Instalar
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                    <DataTablePagination
                      page={searchResultsPagination.page}
                      pageSize={searchResultsPagination.pageSize}
                      total={searchResultsPagination.total}
                      onPageChange={searchResultsPagination.setPage}
                      onPageSizeChange={searchResultsPagination.setPageSize}
                      hideWhenSinglePage
                    />
                  </>
                )}
              </div>
            )}
          </div>

          {aptLog && (
            <pre
              ref={aptLogRef}
              className="max-h-72 overflow-auto rounded-lg border bg-black p-3 font-mono text-[11px] text-zinc-200"
            >
              {aptLog}
            </pre>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
