import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  Cloud,
  FileJson,
  Globe,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Shield,
  TerminalSquare,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { monitoringApi } from '../api/monitoring.api';
import { useCloudflareStatus } from '../hooks/use-monitoring';
import { CloudflareAccessTab } from './CloudflareAccessTab';
import { CloudflareAnalyticsTab } from './CloudflareAnalyticsTab';
import { CloudflareBlueprintPanel } from './CloudflareBlueprintPanel';
import { CloudflareEdgeControlTab } from './CloudflareEdgeControlTab';

export function CloudflareTunnelPanel() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading, isError, error, refetch, isFetching } = useCloudflareStatus();
  const [activeSection, setActiveSection] = useState<
    'status' | 'analytics' | 'routes' | 'dns' | 'access' | 'edge' | 'blueprint' | 'config'
  >('status');
  const [showLogs, setShowLogs] = useState(false);

  // Config API Cloudflare
  const [cfToken, setCfToken] = useState('');
  const [cfAccountId, setCfAccountId] = useState('');
  const [cfTunnelId, setCfTunnelId] = useState('');
  const [cfZoneId, setCfZoneId] = useState('');
  const [cfZoneName, setCfZoneName] = useState('');
  const [hydratedCf, setHydratedCf] = useState(false);

  // Publicar App 1-Clique
  const [pubHost, setPubHost] = useState('');
  const [pubService, setPubService] = useState('http://localhost:80');
  const [pubPath, setPubPath] = useState('');
  const [pubCreateDns, setPubCreateDns] = useState(true);

  // Novo registro DNS
  const [dnsType, setDnsType] = useState<'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX'>('CNAME');
  const [dnsName, setDnsName] = useState('');
  const [dnsContent, setDnsContent] = useState('');
  const [dnsProxied, setDnsProxied] = useState(true);

  // Filtros de rotas e DNS
  const [routeSearch, setRouteSearch] = useState('');
  const [dnsSearch, setDnsSearch] = useState('');
  const [dnsTypeFilter, setDnsTypeFilter] = useState<'ALL' | 'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX'>('ALL');

  const apiConfigQuery = useQuery({
    queryKey: queryKeys.monitoring.cloudflareApiConfig,
    queryFn: monitoringApi.getCloudflareApiConfig,
  });

  const apiConfigured = Boolean(apiConfigQuery.data?.configured);

  const routesQuery = useQuery({
    queryKey: queryKeys.monitoring.cloudflareRoutes,
    queryFn: monitoringApi.getCloudflareRoutes,
    enabled: apiConfigured,
  });

  const dnsQuery = useQuery({
    queryKey: queryKeys.monitoring.cloudflareDns,
    queryFn: monitoringApi.getCloudflareDns,
    enabled: apiConfigured,
  });

  useEffect(() => {
    const cfg = apiConfigQuery.data;
    if (cfg && !hydratedCf) {
      setCfAccountId(cfg.accountId);
      setCfTunnelId(cfg.tunnelId);
      setCfZoneId(cfg.zoneId);
      setCfZoneName(cfg.zoneName);
      setHydratedCf(true);
    }
  }, [apiConfigQuery.data, hydratedCf]);

  const saveConfigMutation = useMutation({
    mutationFn: () =>
      monitoringApi.saveCloudflareApiConfig({
        apiToken: cfToken.trim() || undefined,
        accountId: cfAccountId.trim(),
        tunnelId: cfTunnelId.trim(),
        zoneId: cfZoneId.trim(),
        zoneName: cfZoneName.trim(),
      }),
    onSuccess: () => {
      toast.success('Credenciais Cloudflare API salvas criptografadas (AES-256-GCM).');
      setCfToken('');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareApiConfig });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareRoutes });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.statusPageContext });
      void qc.invalidateQueries({ queryKey: queryKeys.auth.allowedEmails });
      void qc.invalidateQueries({ queryKey: queryKeys.deploy.catalog });
      void qc.invalidateQueries({ queryKey: ['monitoring', 'cloudflare'] });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar Cloudflare API.'),
  });

  const publishMutation = useMutation({
    mutationFn: () =>
      monitoringApi.publishCloudflareApp({
        hostname: pubHost.trim(),
        service: pubService.trim(),
        path: pubPath.trim() || undefined,
        createDnsCname: pubCreateDns,
      }),
    onSuccess: (res) => {
      toast.success(`Rota publicada no Tunnel! ${res.dnsMessage}`);
      setPubHost('');
      setPubPath('');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareRoutes });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Falha ao publicar rota.'),
  });

  const removeRouteMutation = useMutation({
    mutationFn: (idxToRemove: number) => {
      const current = routesQuery.data?.routes ?? [];
      const next = current.filter((_, i) => i !== idxToRemove);
      return monitoringApi.saveCloudflareRoutes(next);
    },
    onSuccess: () => {
      toast.success('Rota removida do Tunnel.');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareRoutes });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar rotas.'),
  });

  const createDnsMutation = useMutation({
    mutationFn: () =>
      monitoringApi.createCloudflareDns({
        type: dnsType,
        name: dnsName.trim(),
        content: dnsContent.trim(),
        proxied: dnsType === 'TXT' || dnsType === 'MX' ? false : dnsProxied,
        ttl: 1,
      }),
    onSuccess: (created) => {
      toast.success(`DNS ${created.type} ${created.name} criado.`);
      setDnsName('');
      setDnsContent('');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar registro DNS.'),
  });

  const deleteDnsMutation = useMutation({
    mutationFn: monitoringApi.deleteCloudflareDns,
    onSuccess: () => {
      toast.success('Registro DNS removido.');
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover registro DNS.'),
  });

  const filteredRoutes = useMemo(() => {
    const q = routeSearch.trim().toLowerCase();
    return (routesQuery.data?.routes ?? [])
      .map((route, originalIndex) => ({ route, originalIndex }))
      .filter(
        ({ route }) =>
          !q ||
          route.hostname.toLowerCase().includes(q) ||
          route.service.toLowerCase().includes(q) ||
          (route.path ?? '').toLowerCase().includes(q),
      );
  }, [routesQuery.data?.routes, routeSearch]);
  const routesPagination = usePagination(filteredRoutes, {
    defaultPageSize: 15,
    resetKey: routeSearch,
  });

  const filteredDnsRecords = useMemo(() => {
    const q = dnsSearch.trim().toLowerCase();
    return (dnsQuery.data?.records ?? []).filter((rec) => {
      if (dnsTypeFilter !== 'ALL' && rec.type !== dnsTypeFilter) return false;
      return (
        !q ||
        rec.name.toLowerCase().includes(q) ||
        rec.content.toLowerCase().includes(q) ||
        rec.type.toLowerCase().includes(q)
      );
    });
  }, [dnsQuery.data?.records, dnsSearch, dnsTypeFilter]);
  const dnsPagination = usePagination(filteredDnsRecords, {
    defaultPageSize: 20,
    resetKey: `${dnsSearch}|${dnsTypeFilter}`,
  });

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-sky-400" />
            Cloudflare Tunnel &amp; DNS Manager
          </CardTitle>
          <CardDescription>
            Central completa Cloudflare: daemon QUIC, Analytics/Gráficos, Rotas Tunnel, DNS, Access Zero Trust, Cache, SSL/TLS e Firewall na borda.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={data?.healthy ? 'success' : 'destructive'}>
            {data?.healthy ? 'Online' : 'Indisponível'}
          </Badge>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void refetch();
              void qc.invalidateQueries({ queryKey: ['monitoring', 'cloudflare'] });
            }}
            disabled={isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div role="tablist" aria-label="Seções do Cloudflare Tunnel" className="flex flex-wrap gap-1.5 border-b pb-3">
          {(
            [
              { id: 'status', label: 'Status Daemon', icon: Cloud },
              { id: 'analytics', label: 'Analytics & Gráficos', icon: BarChart3 },
              { id: 'routes', label: `Rotas Tunnel (${routesQuery.data?.routes.length ?? 0})`, icon: Rocket },
              { id: 'dns', label: `DNS Records (${dnsQuery.data?.records.length ?? 0})`, icon: Globe },
              { id: 'access', label: 'Access (Zero Trust)', icon: Lock },
              { id: 'edge', label: 'Cache, SSL & Firewall', icon: Shield },
              { id: 'blueprint', label: 'Blueprint / Clonar', icon: FileJson },
              { id: 'config', label: 'Config API', icon: KeyRound },
            ] as const
          ).map((sec) => {
            const Icon = sec.icon;
            const active = activeSection === sec.id;
            return (
              <Button
                key={sec.id}
                type="button"
                role="tab"
                aria-selected={active}
                size="sm"
                variant={active ? 'secondary' : 'ghost'}
                className={`h-8 gap-1.5 rounded-full px-3 text-xs ${active ? 'border border-primary/30 font-semibold text-foreground' : 'text-muted-foreground'}`}
                onClick={() => setActiveSection(sec.id)}
              >
                <Icon className="h-3.5 w-3.5" /> {sec.label}
              </Button>
            );
          })}
        </div>

        {/* STATUS DO DAEMON */}
        {activeSection === 'status' && (
          <div className="space-y-4">
            {isError ? (
              <QueryErrorCard
                error={error}
                title="Erro ao consultar status do Cloudflare Tunnel"
                onRetry={() => void refetch()}
                isRetrying={isFetching}
              />
            ) : isLoading || !data ? (
              <Skeleton className="h-28 w-full" />
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border bg-muted/30 p-3">
                    <div className="text-xs text-muted-foreground">Modo de Execução</div>
                    <div className="mt-1 font-mono text-sm font-semibold">
                      {data.mode} {data.podName ? `(${data.podName})` : ''}
                    </div>
                  </div>
                  <div className="rounded-lg border bg-muted/30 p-3">
                    <div className="text-xs text-muted-foreground">Conexões QUIC</div>
                    <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
                      {data.activeConnections} ativas
                    </div>
                  </div>
                  <div className="rounded-lg border bg-muted/30 p-3">
                    <div className="text-xs text-muted-foreground">Versão</div>
                    <div className="mt-1 font-mono text-sm font-semibold">{data.version ?? '—'}</div>
                  </div>
                  <div className="rounded-lg border bg-muted/30 p-3">
                    <div className="text-xs text-muted-foreground">PoPs Cloudflare</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {data.edgeLocations.length > 0 ? (
                        data.edgeLocations.map((loc) => (
                          <Badge key={loc} variant="info" className="font-mono text-[10px]">
                            <Globe className="h-2.5 w-2.5" />
                            {loc.toUpperCase()}
                          </Badge>
                        ))
                      ) : (
                        <span className="font-mono text-xs text-muted-foreground">—</span>
                      )}
                    </div>
                  </div>
                </div>

                {data.latestVersionHint && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-500">
                    <TriangleAlert className="h-4 w-4 shrink-0" />
                    <span>
                      Atualização disponível do <code className="font-mono">cloudflared</code>:{' '}
                      <strong>{data.version}</strong> → <strong>{data.latestVersionHint}</strong>.
                    </span>
                  </div>
                )}

                {data.error && (
                  <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-400">
                    {data.error}
                  </p>
                )}

                {data.recentLogs.length > 0 && (
                  <div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => setShowLogs((prev) => !prev)}
                    >
                      <TerminalSquare className="h-3.5 w-3.5" />
                      {showLogs ? 'Ocultar logs recentes' : `Ver últimos ${data.recentLogs.length} logs`}
                    </Button>
                    {showLogs && (
                      <pre className="mt-2 max-h-60 overflow-auto rounded-lg border bg-black p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
                        {data.recentLogs.join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ROTAS DO TUNNEL + PUBLICAR 1-CLIQUE */}
        {activeSection === 'routes' && (
          <div className="space-y-4">
            {!apiConfigured ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Configure o Token da Cloudflare API na aba &quot;Config API&quot; para gerenciar Public Hostnames e
                publicar apps em 1 clique.
              </p>
            ) : (
              <>
                <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3 text-xs">
                  <div className="font-semibold">Publicar Rota 1-Clique (Tunnel + CNAME DNS)</div>
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_110px]">
                    <Input
                      value={pubHost}
                      onChange={(e) => setPubHost(e.target.value)}
                      placeholder="app.seudominio.com"
                      className="h-8 font-mono text-xs"
                    />
                    <Input
                      value={pubService}
                      onChange={(e) => setPubService(e.target.value)}
                      placeholder="http://traefik.kube-system.svc.cluster.local:80"
                      className="h-8 font-mono text-xs"
                    />
                    <Input
                      value={pubPath}
                      onChange={(e) => setPubPath(e.target.value)}
                      placeholder="Path (opc.)"
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2">
                      <Switch checked={pubCreateDns} onCheckedChange={setPubCreateDns} />
                      <span>Criar automaticamente CNAME proxied na Zona DNS</span>
                    </label>
                    <Button
                      size="sm"
                      disabled={!pubHost.trim() || !pubService.trim() || publishMutation.isPending}
                      onClick={() => publishMutation.mutate()}
                    >
                      <Rocket className="h-3.5 w-3.5" /> Publicar Rota (PIN)
                    </Button>
                  </div>
                </div>

                <div className="relative max-w-sm">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={routeSearch}
                    onChange={(e) => setRouteSearch(e.target.value)}
                    placeholder="Filtrar rotas por hostname ou service..."
                    aria-label="Filtrar rotas do Tunnel"
                    className="h-8 pl-8 font-mono text-xs"
                  />
                </div>

                {routesQuery.isError ? (
                  <QueryErrorCard
                    error={routesQuery.error}
                    title="Erro ao carregar rotas do Tunnel"
                    onRetry={() => void routesQuery.refetch()}
                    isRetrying={routesQuery.isFetching}
                  />
                ) : routesQuery.isLoading ? (
                  <Skeleton className="h-32 w-full" />
                ) : !filteredRoutes.length ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Nenhuma rota remota configurada para o filtro atual.
                  </p>
                ) : (
                  <>
                    <div className="divide-y rounded-lg border font-mono text-xs">
                      {routesPagination.pageItems.map(({ route: r, originalIndex }) => (
                        <div key={`${r.hostname}-${r.path ?? ''}-${originalIndex}`} className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <a
                              href={`https://${r.hostname}${r.path ?? ''}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-semibold text-primary hover:underline"
                            >
                              https://{r.hostname}
                              {r.path ?? ''}
                            </a>
                            <div className="truncate text-[11px] text-muted-foreground">→ {r.service}</div>
                          </div>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Remover rota ${r.hostname}`}
                            className="h-7 w-7 text-rose-500"
                            disabled={removeRouteMutation.isPending}
                            onClick={async () => {
                              if (await confirm(`Remover rota "${r.hostname}" do Cloudflare Tunnel?`)) {
                                removeRouteMutation.mutate(originalIndex);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                    <DataTablePagination
                      page={routesPagination.page}
                      pageSize={routesPagination.pageSize}
                      total={routesPagination.total}
                      onPageChange={routesPagination.setPage}
                      onPageSizeChange={routesPagination.setPageSize}
                    />
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* DNS RECORDS */}
        {activeSection === 'dns' && (
          <div className="space-y-4">
            {!apiConfigured ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                Configure a Cloudflare API na aba &quot;Config API&quot; para gerenciar registros DNS.
              </p>
            ) : (
              <>
                <div className="grid gap-2 rounded-lg border bg-muted/20 p-3 text-xs sm:grid-cols-[90px_1fr_1fr_auto_auto]">
                  <select
                    value={dnsType}
                    onChange={(e) => setDnsType(e.target.value as typeof dnsType)}
                    className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
                  >
                    {(['CNAME', 'A', 'AAAA', 'TXT', 'MX'] as const).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <Input
                    value={dnsName}
                    onChange={(e) => setDnsName(e.target.value)}
                    placeholder="sub.seudominio.com"
                    className="h-8 font-mono text-xs"
                  />
                  <Input
                    value={dnsContent}
                    onChange={(e) => setDnsContent(e.target.value)}
                    placeholder="destino / IP / valor"
                    className="h-8 font-mono text-xs"
                  />
                  <label className="flex items-center gap-1.5 px-1">
                    <Switch
                      checked={dnsType === 'TXT' || dnsType === 'MX' ? false : dnsProxied}
                      disabled={dnsType === 'TXT' || dnsType === 'MX'}
                      onCheckedChange={setDnsProxied}
                    />
                    <span className={dnsType === 'TXT' || dnsType === 'MX' ? 'text-muted-foreground' : ''}>
                      Proxy
                    </span>
                  </label>
                  <Button
                    size="sm"
                    className="h-8"
                    disabled={!dnsName.trim() || !dnsContent.trim() || createDnsMutation.isPending}
                    onClick={() => createDnsMutation.mutate()}
                  >
                    <Plus className="h-3.5 w-3.5" /> Criar
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[200px] flex-1 max-w-sm">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={dnsSearch}
                      onChange={(e) => setDnsSearch(e.target.value)}
                      placeholder="Filtrar DNS por nome ou valor..."
                      aria-label="Filtrar registros DNS"
                      className="h-8 pl-8 font-mono text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(['ALL', 'A', 'AAAA', 'CNAME', 'TXT', 'MX'] as const).map((t) => (
                      <Button
                        key={t}
                        type="button"
                        size="sm"
                        variant={dnsTypeFilter === t ? 'default' : 'outline'}
                        className="h-7 px-2 font-mono text-[11px]"
                        onClick={() => setDnsTypeFilter(t)}
                      >
                        {t}
                      </Button>
                    ))}
                  </div>
                </div>

                {dnsQuery.isError ? (
                  <QueryErrorCard
                    error={dnsQuery.error}
                    title="Erro ao carregar registros DNS"
                    onRetry={() => void dnsQuery.refetch()}
                    isRetrying={dnsQuery.isFetching}
                  />
                ) : dnsQuery.isLoading ? (
                  <Skeleton className="h-40 w-full" />
                ) : !filteredDnsRecords.length ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Nenhum registro DNS encontrado para os filtros aplicados.
                  </p>
                ) : (
                  <>
                    <div className="divide-y rounded-lg border font-mono text-xs">
                      {dnsPagination.pageItems.map((rec) => (
                        <div key={rec.id} className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="text-[10px]">
                                {rec.type}
                              </Badge>
                              <span className="truncate font-semibold">{rec.name}</span>
                              {rec.proxied && <Badge variant="warning">Proxied</Badge>}
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">{rec.content}</div>
                          </div>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Excluir registro DNS ${rec.name}`}
                            className="h-7 w-7 text-rose-500"
                            disabled={deleteDnsMutation.isPending}
                            onClick={async () => {
                              if (await confirm(`Excluir registro DNS ${rec.type} ${rec.name}?`)) {
                                deleteDnsMutation.mutate(rec.id);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                    <DataTablePagination
                      page={dnsPagination.page}
                      pageSize={dnsPagination.pageSize}
                      total={dnsPagination.total}
                      onPageChange={dnsPagination.setPage}
                      onPageSizeChange={dnsPagination.setPageSize}
                    />
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* ANALYTICS & GRÁFICOS */}
        {activeSection === 'analytics' && (
          <CloudflareAnalyticsTab apiConfigured={apiConfigured} />
        )}

        {/* ACCESS (ZERO TRUST SSO) */}
        {activeSection === 'access' && (
          <CloudflareAccessTab
            apiConfigured={apiConfigured}
            tunnelRoutes={routesQuery.data?.routes ?? []}
          />
        )}

        {/* CACHE, SSL/TLS & FIREWALL NA BORDA */}
        {activeSection === 'edge' && (
          <CloudflareEdgeControlTab apiConfigured={apiConfigured} />
        )}

        {/* BLUEPRINT / CLONAR JSON */}
        {activeSection === 'blueprint' && (
          <CloudflareBlueprintPanel
            apiConfigured={apiConfigured}
            zoneName={apiConfigQuery.data?.zoneName ?? ''}
          />
        )}

        {/* CONFIG API CLOUDFLARE */}
        {activeSection === 'config' && (
          <div className="max-w-xl space-y-3 text-xs">
            <p className="text-muted-foreground leading-relaxed">
              Crie um API Token no painel Cloudflare com permissões{' '}
              <code>Account: Cloudflare Tunnel (Write)</code>, <code>Zone: DNS (Write)</code> e, para controle
              total sem sair do painel, <code>Zone: Analytics (Read)</code>, <code>Cache Purge</code>,{' '}
              <code>Zone Settings (Write)</code>, <code>Firewall Services (Write)</code> e{' '}
              <code>Account: Access Apps and Policies (Write)</code>. Armazenado criptografado (AES-256-GCM).
            </p>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">
                API Token {apiConfigQuery.data?.tokenPreview ? `(atual: ${apiConfigQuery.data.tokenPreview})` : ''}
              </label>
              <Input
                type="password"
                value={cfToken}
                onChange={(e) => setCfToken(e.target.value)}
                placeholder="Deixe vazio para manter o token atual"
                className="font-mono text-xs"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Account ID</label>
                <Input
                  value={cfAccountId}
                  onChange={(e) => setCfAccountId(e.target.value)}
                  placeholder="32 caracteres hex"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Tunnel ID (UUID)</label>
                <Input
                  value={cfTunnelId}
                  onChange={(e) => setCfTunnelId(e.target.value)}
                  placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Zone ID</label>
                <Input
                  value={cfZoneId}
                  onChange={(e) => setCfZoneId(e.target.value)}
                  placeholder="32 caracteres hex"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Domínio Principal (opcional)</label>
                <Input
                  value={cfZoneName}
                  onChange={(e) => setCfZoneName(e.target.value)}
                  placeholder="seudominio.com"
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <Button
              size="sm"
              disabled={!cfAccountId.trim() || !cfTunnelId.trim() || !cfZoneId.trim() || saveConfigMutation.isPending}
              onClick={() => saveConfigMutation.mutate()}
            >
              <Save className="h-3.5 w-3.5" /> Salvar Credenciais Cloudflare (PIN)
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
