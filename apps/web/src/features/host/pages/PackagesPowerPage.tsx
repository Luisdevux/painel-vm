import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Container,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  Package,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { useSystemStatus } from '@/features/overview/hooks/use-overview';
import { hostApi } from '../api/host.api';

export function PackagesPowerPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const { data: sysStatus } = useSystemStatus();

  // APT stream state
  const [aptStreaming, setAptStreaming] = useState(false);
  const [aptLog, setAptLog] = useState<string>('');
  const wsRef = useRef<WebSocket | null>(null);
  const aptLogRef = useRef<HTMLPreElement | null>(null);
  const mountedRef = useRef(true);
  const [upgradableFilter, setUpgradableFilter] = useState('');
  const [pkgSearch, setPkgSearch] = useState('');
  const [pkgQueryTerm, setPkgQueryTerm] = useState('');
  const [confirmHost, setConfirmHost] = useState('');

  // System / Swap / Hosts / KeepAlive state
  const [newHostname, setNewHostname] = useState('');
  const [newTimezone, setNewTimezone] = useState('');
  const [hostsText, setHostsText] = useState('');
  const [hostsLoaded, setHostsLoaded] = useState(false);
  const [swapSizeGb, setSwapSizeGb] = useState('8');
  const [dmesgOnlyErrors, setDmesgOnlyErrors] = useState(false);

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

  const sysInfoQuery = useQuery({
    queryKey: queryKeys.host.systemInfo,
    queryFn: hostApi.getSystemInfo,
  });

  useEffect(() => {
    if (sysInfoQuery.data && !hostsLoaded) {
      setNewHostname(sysInfoQuery.data.hostname);
      setNewTimezone(sysInfoQuery.data.timezone);
      setHostsText(sysInfoQuery.data.hostsContent);
      setHostsLoaded(true);
    }
  }, [sysInfoQuery.data, hostsLoaded]);

  const dmesgQuery = useQuery({
    queryKey: queryKeys.host.dmesg(dmesgOnlyErrors),
    queryFn: () => hostApi.getDmesg(dmesgOnlyErrors, 250),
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

  const hostnameMutation = useMutation({
    mutationFn: () => hostApi.updateHostname({ hostname: newHostname.trim() }),
    onSuccess: () => {
      toast.success('Hostname atualizado.');
      void qc.invalidateQueries({ queryKey: queryKeys.host.systemInfo });
      void qc.invalidateQueries({ queryKey: queryKeys.system.status });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alterar hostname.'),
  });

  const timezoneMutation = useMutation({
    mutationFn: () => hostApi.updateTimezone({ timezone: newTimezone.trim() }),
    onSuccess: () => {
      toast.success('Timezone atualizado.');
      void qc.invalidateQueries({ queryKey: queryKeys.host.systemInfo });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alterar timezone.'),
  });

  const hostsMutation = useMutation({
    mutationFn: () => hostApi.saveHostsFile({ content: hostsText }),
    onSuccess: () => {
      toast.success('/etc/hosts salvo com sucesso.');
      void qc.invalidateQueries({ queryKey: queryKeys.host.systemInfo });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar /etc/hosts.'),
  });

  const swapMutation = useMutation({
    mutationFn: () => hostApi.resizeSwap({ sizeGb: Number(swapSizeGb) }),
    onSuccess: (res) => {
      toast.success(res.message);
      void qc.invalidateQueries({ queryKey: queryKeys.host.systemInfo });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alterar Swapfile.'),
  });

  const keepaliveMutation = useMutation({
    mutationFn: (action: 'pause' | 'resume' | 'restart') => hostApi.controlKeepAlive({ action }),
    onSuccess: (_, action) => {
      toast.success(`Oracle Keep-Alive: ação "${action}" aplicada.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.systemInfo });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao controlar Oracle Keep-Alive.'),
  });

  const rebootMutation = useMutation({
    mutationFn: hostApi.rebootHost,
    onSuccess: (res) => {
      setConfirmHost('');
      toast.warning(res.message);
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao reiniciar VM.'),
  });

  const handleReboot = (e: FormEvent) => {
    e.preventDefault();
    if (!confirmHost.trim()) return;
    rebootMutation.mutate({ confirmHostname: confirmHost.trim() });
  };

  const sysInfo = sysInfoQuery.data;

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
        className="mb-0"
        title="Pacotes APT, Sistema & Energia"
        description="APT com stream ao vivo, busca/instalação de pacotes, Docker 1-clique, Swap, Kernel dmesg, /etc/hosts e Oracle Keep-Alive."
      />

      <Tabs defaultValue="apt" className="space-y-4">
        <TabsList className="flex h-auto flex-wrap justify-start gap-1">
          <TabsTrigger value="apt" className="gap-1.5">
            <Package className="h-3.5 w-3.5" /> Pacotes APT ({data?.upgradableCount ?? 0})
          </TabsTrigger>
          <TabsTrigger value="system" className="gap-1.5">
            <HardDrive className="h-3.5 w-3.5" /> Sistema, Swap & Keep-Alive
          </TabsTrigger>
          <TabsTrigger value="kernel" className="gap-1.5">
            <Terminal className="h-3.5 w-3.5" /> Kernel (dmesg) & Energia
          </TabsTrigger>
        </TabsList>

        {/* ABA APT */}
        <TabsContent value="apt" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Package className="h-4 w-4" />
                  Atualizações APT ({data?.upgradableCount ?? 0} pendentes)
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
                <Button
                  size="sm"
                  disabled={aptStreaming}
                  onClick={() => void runAptStream('upgrade')}
                >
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
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                  <div>
                    <strong>Reinicialização recomendada (/var/run/reboot-required):</strong> atualizações de kernel ou bibliotecas críticas exigem reboot para entrar em vigor
                    {data.rebootRequiredPackages.length > 0 && (
                      <span className="ml-1 font-mono">
                        ({data.rebootRequiredPackages.slice(0, 5).join(', ')}
                        {data.rebootRequiredPackages.length > 5 ? '...' : ''})
                      </span>
                    )}.
                  </div>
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
                  Nenhuma atualização pendente detectada (rode <code className="font-mono">apt update</code> para sincronizar índices).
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
                <div className="text-xs font-semibold">Buscar & Instalar / Remover Pacotes Ubuntu (APT)</div>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pkgSearch.trim().length >= 2) setPkgQueryTerm(pkgSearch.trim());
                  }}
                >
                  <Input
                    value={pkgSearch}
                    onChange={(e) => setPkgSearch(e.target.value)}
                    placeholder="Buscar pacote (ex: fail2ban, htop, jq, sqlite3, nginx)..."
                    className="font-mono text-xs"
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
                                  <span className="font-semibold">{item.name}</span>
                                  {item.installed && <Badge variant="success">instalado</Badge>}
                                </div>
                                <div className="truncate text-[11px] text-muted-foreground">{item.description}</div>
                              </div>
                              {item.installed ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 px-2 text-xs text-rose-500"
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
                                  className="h-7 px-2 text-xs"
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
        </TabsContent>

        {/* ABA SISTEMA, SWAP & KEEP-ALIVE */}
        <TabsContent value="system" className="space-y-4">
          {sysInfoQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {/* Oracle Keep-Alive Control */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2">
                      <Cpu className="h-4 w-4 text-amber-500" /> Oracle Keep-Alive (DaemonSet K3s)
                    </span>
                    <Badge
                      variant={
                        !sysInfo?.keepalive.found
                          ? 'secondary'
                          : sysInfo.keepalive.paused
                            ? 'warning'
                            : 'success'
                      }
                    >
                      {!sysInfo?.keepalive.found
                        ? 'Não encontrado'
                        : sysInfo.keepalive.paused
                          ? 'Pausado'
                          : `Ativo (${sysInfo.keepalive.ready}/${sysInfo.keepalive.desired})`}
                    </Badge>
                  </CardTitle>
                  <CardDescription>
                    Controle o workload <code>kube-system/oracle-keepalive</code> sem removê-lo do cluster.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  {sysInfo?.keepalive.found ? (
                    <>
                      <div className="rounded-md border bg-muted/20 p-2.5 font-mono text-[11px] text-muted-foreground">
                        Imagem: {sysInfo.keepalive.image ?? '—'}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {sysInfo.keepalive.paused ? (
                          <Button
                            size="sm"
                            disabled={keepaliveMutation.isPending}
                            onClick={() => keepaliveMutation.mutate('resume')}
                          >
                            <Play className="h-3.5 w-3.5" /> Retomar Keep-Alive (PIN)
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={keepaliveMutation.isPending}
                            onClick={() => keepaliveMutation.mutate('pause')}
                          >
                            <Pause className="h-3.5 w-3.5" /> Pausar Keep-Alive (PIN)
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={keepaliveMutation.isPending}
                          onClick={() => keepaliveMutation.mutate('restart')}
                        >
                          <RotateCw className="h-3.5 w-3.5" /> Reiniciar Pod
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="text-muted-foreground">
                      DaemonSet <code>kube-system/oracle-keepalive</code> não detectado neste cluster.
                    </p>
                  )}
                </CardContent>
              </Card>

              {/* Hostname & Timezone */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Identidade & Fuso Horário</CardTitle>
                  <CardDescription className="font-mono text-xs">
                    Kernel {sysInfo?.kernelRelease ?? '—'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex gap-2">
                    <Input
                      value={newHostname}
                      onChange={(e) => setNewHostname(e.target.value)}
                      placeholder="hostname"
                      className="font-mono text-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={hostnameMutation.isPending || !newHostname.trim()}
                      onClick={() => hostnameMutation.mutate()}
                    >
                      Hostname (PIN)
                    </Button>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={newTimezone}
                      onChange={(e) => setNewTimezone(e.target.value)}
                      placeholder="America/Sao_Paulo"
                      className="font-mono text-xs"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={timezoneMutation.isPending || !newTimezone.trim()}
                      onClick={() => timezoneMutation.mutate()}
                    >
                      Timezone (PIN)
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Swapfile Manager */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Gerenciador de Swapfile (/swapfile)</CardTitle>
                  <CardDescription className="font-mono text-xs">
                    Uso atual: {formatBytes(sysInfo?.swap.usedBytes ?? 0)} /{' '}
                    {formatBytes(sysInfo?.swap.totalBytes ?? 0)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      max={32}
                      value={swapSizeGb}
                      onChange={(e) => setSwapSizeGb(e.target.value)}
                      className="w-28 font-mono text-xs"
                    />
                    <span className="text-xs text-muted-foreground">GB (0 = desativar)</span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={swapMutation.isPending}
                      onClick={async () => {
                        if (await confirm(`Recriar /swapfile com ${swapSizeGb} GB?`)) {
                          swapMutation.mutate();
                        }
                      }}
                    >
                      Aplicar Swap (PIN)
                    </Button>
                  </div>
                  {sysInfo?.sysctlHighlights && sysInfo.sysctlHighlights.length > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 pt-2 font-mono text-[11px]">
                      {sysInfo.sysctlHighlights.map((s) => (
                        <div key={s.key} className="rounded border bg-muted/20 px-2 py-1">
                          <div className="truncate text-muted-foreground">{s.key}</div>
                          <div className="font-semibold">{s.value}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* /etc/hosts Editor */}
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-sm">Editor /etc/hosts</CardTitle>
                    <CardDescription>Resolução DNS local do host Ubuntu</CardDescription>
                  </div>
                  <Button
                    size="sm"
                    disabled={hostsMutation.isPending}
                    onClick={() => hostsMutation.mutate()}
                  >
                    <Save className="h-3.5 w-3.5" /> Salvar (PIN)
                  </Button>
                </CardHeader>
                <CardContent>
                  <textarea
                    value={hostsText}
                    onChange={(e) => setHostsText(e.target.value)}
                    rows={8}
                    className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs"
                  />
                </CardContent>
              </Card>
            </div>
          )}
        </TabsContent>

        {/* ABA KERNEL DMESG & ENERGIA */}
        <TabsContent value="kernel" className="space-y-4">
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Terminal className="h-4 w-4" /> Ring Buffer do Kernel (dmesg)
                  {(dmesgQuery.data?.oomCount ?? 0) > 0 && (
                    <Badge variant="destructive">{dmesgQuery.data?.oomCount} evento(s) OOM!</Badge>
                  )}
                </CardTitle>
                <CardDescription>Detecta falhas de hardware, rede, disco e OOM Killer do Linux.</CardDescription>
              </div>
              <div className="flex items-center gap-3">
                <label className="flex cursor-pointer items-center gap-2 text-xs">
                  <Switch checked={dmesgOnlyErrors} onCheckedChange={setDmesgOnlyErrors} />
                  <span>Apenas avisos/erros</span>
                </label>
                <Button size="sm" variant="outline" onClick={() => void dmesgQuery.refetch()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="max-h-80 overflow-auto rounded-lg bg-[#09090b] p-3 font-mono text-[11px] leading-relaxed">
                {dmesgQuery.isLoading ? (
                  <p className="text-muted-foreground">Carregando dmesg...</p>
                ) : !dmesgQuery.data?.entries.length ? (
                  <p className="text-muted-foreground">Nenhuma mensagem do kernel para o filtro atual.</p>
                ) : (
                  dmesgQuery.data.entries.map((e, idx) => (
                    <div
                      key={idx}
                      className={
                        e.isOom
                          ? 'bg-rose-500/20 px-1 text-rose-300'
                          : e.isError
                            ? 'text-amber-300'
                            : 'text-zinc-300'
                      }
                    >
                      {e.message}
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>

          <Card className="border-rose-500/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-rose-500">
                <Power className="h-4 w-4" />
                Reiniciar Máquina Virtual (Zona Crítica)
              </CardTitle>
              <CardDescription>
                Exige Modo Elevado (PIN) e confirmação digitando o hostname exato:{' '}
                <code className="font-mono font-semibold text-foreground">
                  {sysStatus?.hostname ?? 'vm-luis'}
                </code>
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleReboot} className="flex flex-wrap items-center gap-2">
                <Input
                  placeholder={`Digite "${sysStatus?.hostname ?? 'vm-luis'}" para confirmar`}
                  value={confirmHost}
                  onChange={(e) => setConfirmHost(e.target.value)}
                  className="max-w-xs font-mono text-xs"
                />
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={rebootMutation.isPending || confirmHost.trim() !== sysStatus?.hostname}
                >
                  <ShieldAlert className="h-4 w-4" />
                  Reiniciar VM Agora
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
