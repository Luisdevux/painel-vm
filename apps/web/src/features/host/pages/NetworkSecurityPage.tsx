import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  KeyRound,
  Network,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  TerminalSquare,
  Trash2,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import type { NetworkOverviewResponse } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { hostApi } from '../api/host.api';

export function NetworkSecurityPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: queryKeys.host.network,
    queryFn: hostApi.getNetwork,
  });

  // Search & pagination states
  const [portSearch, setPortSearch] = useState('');
  const [ifaceSearch, setIfaceSearch] = useState('');
  const [ufwSearch, setUfwSearch] = useState('');
  const [loginSearch, setLoginSearch] = useState('');
  const [intrusionSearch, setIntrusionSearch] = useState('');
  const [expandedJails, setExpandedJails] = useState<Record<string, boolean>>({});

  // UFW form
  const [ufwAction, setUfwAction] = useState<'allow' | 'deny' | 'limit'>('allow');
  const [ufwPort, setUfwPort] = useState('');
  const [ufwProto, setUfwProto] = useState<'tcp' | 'udp' | 'any'>('tcp');
  const [ufwFromIp, setUfwFromIp] = useState('');
  const [ufwComment, setUfwComment] = useState('');

  const intrusionsQuery = useQuery({
    queryKey: queryKeys.host.intrusions,
    queryFn: hostApi.getIntrusions,
  });

  const postureQuery = useQuery({
    queryKey: queryKeys.host.securityPosture,
    queryFn: hostApi.getSecurityPosture,
  });

  // Fail2Ban manual ban input per jail
  const [f2bBanInputs, setF2bBanInputs] = useState<Record<string, string>>({});

  // SSH Key form
  const [sshKey, setSshKey] = useState('');

  // Diagnostics form
  const [diagTool, setDiagTool] = useState<'ping' | 'dig' | 'tcp' | 'tls'>('ping');
  const [diagTarget, setDiagTarget] = useState('1.1.1.1');
  const [diagPort, setDiagPort] = useState('443');
  const [diagOutput, setDiagOutput] = useState<string | null>(null);

  const addUfw = useMutation({
    mutationFn: hostApi.addUfwRule,
    onSuccess: (ufw) => {
      setUfwPort('');
      setUfwFromIp('');
      setUfwComment('');
      toast.success('Regra UFW adicionada.');
      qc.setQueryData<NetworkOverviewResponse>(queryKeys.host.network, (prev) =>
        prev ? { ...prev, ufw } : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.host.network });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao adicionar regra UFW.'),
  });

  const toggleUfw = useMutation({
    mutationFn: (enabled: boolean) => hostApi.toggleUfw({ enabled }),
    onSuccess: (ufw) => {
      toast.success(ufw.active ? 'UFW ativado (porta SSH 22 protegida).' : 'UFW desativado.');
      qc.setQueryData<NetworkOverviewResponse>(queryKeys.host.network, (prev) =>
        prev ? { ...prev, ufw } : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.host.network });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alternar UFW.'),
  });

  const banIpMutation = useMutation({
    mutationFn: (ip: string) => hostApi.banIpUfw({ ip, comment: 'Banido via Monitor SSH' }),
    onSuccess: (ufw, ip) => {
      toast.success(`IP ${ip} banido no topo das regras UFW.`);
      qc.setQueryData<NetworkOverviewResponse>(queryKeys.host.network, (prev) =>
        prev ? { ...prev, ufw } : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.host.network });
      void qc.invalidateQueries({ queryKey: queryKeys.host.intrusions });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao banir IP.'),
  });

  const banF2bMutation = useMutation({
    mutationFn: ({ jail, ip }: { jail: string; ip: string }) => hostApi.banFail2ban({ jail, ip }),
    onSuccess: (_, { jail, ip }) => {
      setF2bBanInputs((prev) => ({ ...prev, [jail]: '' }));
      toast.success(`IP ${ip} banido na jail ${jail}.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.intrusions });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao banir IP no Fail2Ban.'),
  });

  const unbanF2bMutation = useMutation({
    mutationFn: ({ jail, ip }: { jail: string; ip: string }) => hostApi.unbanFail2ban({ jail, ip }),
    onSuccess: (_, { ip }) => {
      toast.success(`IP ${ip} desbanido do Fail2Ban.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.intrusions });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao desbanir IP.'),
  });

  const delUfw = useMutation({
    mutationFn: hostApi.deleteUfwRule,
    onSuccess: (ufw) => {
      toast.success('Regra UFW removida.');
      qc.setQueryData<NetworkOverviewResponse>(queryKeys.host.network, (prev) =>
        prev ? { ...prev, ufw } : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.host.network });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover regra UFW.'),
  });

  const addSsh = useMutation({
    mutationFn: hostApi.addSshKey,
    onSuccess: (sshKeys) => {
      setSshKey('');
      toast.success('Chave SSH adicionada a authorized_keys.');
      qc.setQueryData<NetworkOverviewResponse>(queryKeys.host.network, (prev) =>
        prev ? { ...prev, sshKeys } : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.host.network });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao adicionar chave SSH.'),
  });

  const delSsh = useMutation({
    mutationFn: hostApi.removeSshKey,
    onSuccess: (sshKeys) => {
      toast.success('Chave SSH removida.');
      qc.setQueryData<NetworkOverviewResponse>(queryKeys.host.network, (prev) =>
        prev ? { ...prev, sshKeys } : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.host.network });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover chave SSH.'),
  });

  const diagMutation = useMutation({
    mutationFn: hostApi.runDiagnostic,
    onSuccess: (res) => setDiagOutput(res.output),
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Falha no diagnóstico.'),
  });

  const handleUfwSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!ufwPort.trim()) return;
    addUfw.mutate({
      action: ufwAction,
      port: ufwPort.trim(),
      protocol: ufwProto,
      fromIp: ufwFromIp.trim() || undefined,
      comment: ufwComment.trim() || undefined,
    });
  };

  const handleSshSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!sshKey.trim()) return;
    addSsh.mutate({ publicKey: sshKey.trim() });
  };

  const handleDiagSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!diagTarget.trim()) return;
    const parsedPort = Number(diagPort);
    diagMutation.mutate({
      tool: diagTool,
      target: diagTarget.trim(),
      ...(diagTool === 'tcp' || diagTool === 'tls'
        ? { port: Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 443 }
        : {}),
    });
  };

  const filteredPorts = useMemo(() => {
    const q = portSearch.trim().toLowerCase();
    return (data?.ports ?? []).filter(
      (p) =>
        !q ||
        String(p.localPort).includes(q) ||
        p.localAddress.toLowerCase().includes(q) ||
        (p.processName ?? '').toLowerCase().includes(q) ||
        p.protocol.toLowerCase().includes(q),
    );
  }, [data?.ports, portSearch]);
  const portsPagination = usePagination(filteredPorts, { defaultPageSize: 15, resetKey: portSearch });

  const filteredInterfaces = useMemo(() => {
    const q = ifaceSearch.trim().toLowerCase();
    return (data?.interfaces ?? []).filter(
      (iface) =>
        !q ||
        iface.name.toLowerCase().includes(q) ||
        iface.addresses.some((a) => (a.cidr ?? a.address).toLowerCase().includes(q)),
    );
  }, [data?.interfaces, ifaceSearch]);
  const interfacesPagination = usePagination(filteredInterfaces, {
    defaultPageSize: 8,
    resetKey: ifaceSearch,
  });

  const filteredUfwRules = useMemo(() => {
    const q = ufwSearch.trim().toLowerCase();
    return (data?.ufw.rules ?? []).filter(
      (r) =>
        !q ||
        r.to.toLowerCase().includes(q) ||
        r.from.toLowerCase().includes(q) ||
        r.action.toLowerCase().includes(q) ||
        String(r.number).includes(q),
    );
  }, [data?.ufw.rules, ufwSearch]);
  const ufwPagination = usePagination(filteredUfwRules, { defaultPageSize: 25, resetKey: ufwSearch });

  const filteredLogins = useMemo(() => {
    const q = loginSearch.trim().toLowerCase();
    return (data?.recentLogins ?? []).filter(
      (l) =>
        !q ||
        l.user.toLowerCase().includes(q) ||
        l.host.toLowerCase().includes(q) ||
        l.tty.toLowerCase().includes(q),
    );
  }, [data?.recentLogins, loginSearch]);
  const loginsPagination = usePagination(filteredLogins, { defaultPageSize: 20, resetKey: loginSearch });

  const filteredIntrusions = useMemo(() => {
    const q = intrusionSearch.trim().toLowerCase();
    return (intrusionsQuery.data?.sshFailedAttempts ?? []).filter(
      (item) =>
        !q ||
        item.ip.toLowerCase().includes(q) ||
        item.users.some((u) => u.toLowerCase().includes(q)),
    );
  }, [intrusionsQuery.data?.sshFailedAttempts, intrusionSearch]);
  const intrusionsPagination = usePagination(filteredIntrusions, {
    defaultPageSize: 15,
    resetKey: intrusionSearch,
  });

  return (
    <div>
      <PageHeader
        title="Rede, Firewall & SSH"
        description="Portas em escuta (ss), regras UFW, chaves autorizadas e diagnósticos de conectividade."
        actions={
          <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        }
      />

      {isError ? (
        <QueryErrorCard
          error={error}
          title="Erro ao carregar dados de rede e firewall"
          onRetry={() => void refetch()}
          isRetrying={isFetching}
        />
      ) : isLoading ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <Tabs defaultValue="ports" className="space-y-4">
          <TabsList className="flex h-auto flex-wrap justify-start gap-1">
            <TabsTrigger value="ports" className="gap-1.5">
              <Network className="h-3.5 w-3.5" /> Portas & Interfaces
            </TabsTrigger>
            <TabsTrigger value="ufw" className="gap-1.5">
              <Shield className="h-3.5 w-3.5" /> Firewall (UFW)
            </TabsTrigger>
            <TabsTrigger value="ssh" className="gap-1.5">
              <KeyRound className="h-3.5 w-3.5" /> Chaves SSH & Logins
            </TabsTrigger>
            <TabsTrigger value="intrusions" className="gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5" /> Intrusões SSH & Fail2Ban
              {(intrusionsQuery.data?.sshFailedAttempts.length ?? 0) > 0 && (
                <Badge variant="warning" className="ml-1 h-4 px-1 font-mono text-[10px]">
                  {intrusionsQuery.data?.sshFailedAttempts.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="posture" className="gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" /> Postura & Usuários
              {(postureQuery.data?.warnings.length ?? 0) > 0 && (
                <Badge variant="warning" className="ml-1 h-4 px-1 font-mono text-[10px]">
                  {postureQuery.data?.warnings.length}
                </Badge>
              )}
            </TabsTrigger>
            <TabsTrigger value="diag" className="gap-1.5">
              <TerminalSquare className="h-3.5 w-3.5" /> Diagnóstico
            </TabsTrigger>
          </TabsList>

          <TabsContent value="ports" className="space-y-4">
            <div className="grid items-start gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle>Portas em Escuta ({data?.ports.length ?? 0})</CardTitle>
                    <CardDescription>Sockets TCP/UDP ativos no host via ss -tulpn</CardDescription>
                  </div>
                  <div className="relative w-full sm:w-56">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={portSearch}
                      onChange={(e) => setPortSearch(e.target.value)}
                      placeholder="Filtrar porta ou processo..."
                      aria-label="Filtrar portas em escuta"
                      className="h-7 pl-8 font-mono text-xs"
                    />
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  {!filteredPorts.length ? (
                    <p className="p-6 text-center text-xs text-muted-foreground">
                      Nenhuma porta listada para os filtros atuais.
                    </p>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left font-mono text-xs">
                          <thead>
                            <tr className="border-b bg-muted/40 text-muted-foreground">
                              <th className="px-4 py-2">Proto</th>
                              <th className="px-4 py-2">Endereço</th>
                              <th className="px-4 py-2">Porta</th>
                              <th className="px-4 py-2">Processo</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {portsPagination.pageItems.map((p, idx) => (
                              <tr key={`${p.protocol}-${p.localAddress}-${p.localPort}-${idx}`}>
                                <td className="px-4 py-2 uppercase">{p.protocol}</td>
                                <td className="px-4 py-2 text-muted-foreground">{p.localAddress}</td>
                                <td className="px-4 py-2 font-semibold">{p.localPort}</td>
                                <td className="px-4 py-2 text-muted-foreground">
                                  {p.processName
                                    ? p.pid !== null
                                      ? `${p.processName} (pid ${p.pid})`
                                      : p.processName
                                    : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="px-4 pb-3">
                        <DataTablePagination
                          page={portsPagination.page}
                          pageSize={portsPagination.pageSize}
                          total={portsPagination.total}
                          onPageChange={portsPagination.setPage}
                          onPageSizeChange={portsPagination.setPageSize}
                          hideWhenSinglePage
                        />
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="space-y-2 pb-3">
                  <CardTitle className="flex items-center justify-between text-base">
                    <span>Interfaces de Rede</span>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      {data?.interfaces.length ?? 0}
                    </Badge>
                  </CardTitle>
                  {(data?.interfaces.length ?? 0) > 6 && (
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        value={ifaceSearch}
                        onChange={(e) => setIfaceSearch(e.target.value)}
                        placeholder="Filtrar interface ou IP..."
                        aria-label="Filtrar interfaces de rede"
                        className="h-7 pl-8 font-mono text-xs"
                      />
                    </div>
                  )}
                </CardHeader>
                <CardContent className="space-y-2.5">
                  {!filteredInterfaces.length ? (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      Nenhuma interface encontrada.
                    </p>
                  ) : (
                    <>
                      {interfacesPagination.pageItems.map((iface) => (
                        <div key={iface.name} className="rounded-lg border p-3 font-mono text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <strong className="truncate">{iface.name}</strong>
                            {iface.internal && <Badge variant="secondary">loopback</Badge>}
                          </div>
                          <div className="mt-1 space-y-0.5 text-muted-foreground">
                            {iface.addresses.map((a, idx) => (
                              <div key={idx} className="truncate">
                                {a.cidr ?? a.address}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                      <DataTablePagination
                        page={interfacesPagination.page}
                        pageSize={interfacesPagination.pageSize}
                        total={interfacesPagination.total}
                        onPageChange={interfacesPagination.setPage}
                        onPageSizeChange={interfacesPagination.setPageSize}
                        pageSizeOptions={[8, 16, 32]}
                        hideWhenSinglePage
                      />
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="ufw" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle>Regras UFW (PIN para alterar)</CardTitle>
                  <CardDescription>
                    Lembre-se que a Oracle Cloud também aplica Security Lists na VCN.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={data?.ufw.active ? 'success' : 'secondary'}>
                    {data?.ufw.active ? 'UFW Ativo' : 'UFW Inativo'}
                  </Badge>
                  {data?.ufw.available && (
                    <Button
                      size="sm"
                      variant={data.ufw.active ? 'outline' : 'default'}
                      disabled={toggleUfw.isPending}
                      onClick={async () => {
                        const next = !data.ufw.active;
                        if (
                          await confirm({
                            title: next ? 'Ativar firewall UFW?' : 'Desativar firewall UFW?',
                            description: next
                              ? 'A porta 22/tcp será garantida antes para evitar lockout SSH.'
                              : 'O firewall da VM ficará desabilitado.',
                            confirmLabel: next ? 'Ativar UFW' : 'Desativar UFW',
                          })
                        ) {
                          toggleUfw.mutate(next);
                        }
                      }}
                    >
                      {data.ufw.active ? 'Desativar' : 'Ativar UFW'}
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-md border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
                  <strong>Dica Oracle Cloud:</strong> liberar uma porta aqui abre o firewall do Ubuntu (UFW). Para
                  tráfego externo direto (sem Cloudflare Tunnel), libere também a porta na{' '}
                  <strong>Ingress Rule da Security List / NSG</strong> da VCN na Oracle Cloud.
                </div>

                <form
                  onSubmit={handleUfwSubmit}
                  className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[110px_130px_100px_165px_1fr_auto]"
                >
                  <div className="space-y-1">
                    <label htmlFor="ufw-action" className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                      Ação
                      <InfoTip text="ALLOW libera a porta; DENY bloqueia conexões; LIMIT permite com proteção contra força bruta (ideal para SSH)." />
                    </label>
                    <select
                      id="ufw-action"
                      value={ufwAction}
                      onChange={(e) => setUfwAction(e.target.value as typeof ufwAction)}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="allow">ALLOW</option>
                      <option value="deny">DENY</option>
                      <option value="limit">LIMIT</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ufw-port" className="text-[11px] font-medium text-muted-foreground">
                      Porta / Range
                    </label>
                    <Input
                      id="ufw-port"
                      placeholder="Ex: 25565"
                      value={ufwPort}
                      onChange={(e) => setUfwPort(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ufw-proto" className="text-[11px] font-medium text-muted-foreground">
                      Protocolo
                    </label>
                    <select
                      id="ufw-proto"
                      value={ufwProto}
                      onChange={(e) => setUfwProto(e.target.value as typeof ufwProto)}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="tcp">TCP</option>
                      <option value="udp">UDP</option>
                      <option value="any">TCP/UDP</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ufw-from" className="text-[11px] font-medium text-muted-foreground">
                      Origem IP/CIDR (opc.)
                    </label>
                    <Input
                      id="ufw-from"
                      placeholder="Qualquer IP"
                      value={ufwFromIp}
                      onChange={(e) => setUfwFromIp(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ufw-comment" className="text-[11px] font-medium text-muted-foreground">
                      Comentário (opc.)
                    </label>
                    <Input
                      id="ufw-comment"
                      placeholder="Ex: Servidor Minecraft"
                      value={ufwComment}
                      onChange={(e) => setUfwComment(e.target.value)}
                    />
                  </div>
                  <div className="flex items-end">
                    <Button type="submit" size="sm" className="h-9 w-full" disabled={addUfw.isPending || !ufwPort.trim()}>
                      <Plus className="h-4 w-4" /> Regra
                    </Button>
                  </div>
                </form>

                {data?.ufw.rules.length ? (
                  <div className="space-y-3">
                    <div className="relative max-w-xs">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        value={ufwSearch}
                        onChange={(e) => setUfwSearch(e.target.value)}
                        placeholder="Filtrar regras UFW..."
                        aria-label="Filtrar regras UFW"
                        className="h-8 pl-8 font-mono text-xs"
                      />
                    </div>
                    {!filteredUfwRules.length ? (
                      <p className="py-4 text-center text-xs text-muted-foreground">
                        Nenhuma regra corresponde ao filtro.
                      </p>
                    ) : (
                      <>
                        <div className="space-y-2">
                          {ufwPagination.pageItems.map((r) => (
                            <div
                              key={r.number}
                              className="flex items-center justify-between rounded-lg border px-3 py-2 font-mono text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-3">
                                <Badge variant="outline">#{r.number}</Badge>
                                <span className="font-semibold">{r.to}</span>
                                <Badge variant={r.action === 'ALLOW' ? 'success' : 'destructive'}>
                                  {r.action}
                                </Badge>
                                <span className="text-muted-foreground">de {r.from}</span>
                              </div>
                              <Button
                                size="icon"
                                variant="ghost"
                                aria-label={`Remover regra UFW #${r.number}`}
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                disabled={delUfw.isPending || addUfw.isPending}
                                onClick={async () => {
                                  if (await confirm(`Remover regra UFW #${r.number}?`)) {
                                    delUfw.mutate(r.number);
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          ))}
                        </div>
                        <DataTablePagination
                          page={ufwPagination.page}
                          pageSize={ufwPagination.pageSize}
                          total={ufwPagination.total}
                          onPageChange={ufwPagination.setPage}
                          onPageSizeChange={ufwPagination.setPageSize}
                          hideWhenSinglePage
                        />
                      </>
                    )}
                  </div>
                ) : (
                  <pre className="rounded-lg bg-muted/40 p-3 font-mono text-xs text-muted-foreground">
                    {data?.ufw.raw || 'Sem regras UFW.'}
                  </pre>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="ssh" className="grid items-start gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Chaves Públicas SSH (~/.ssh/authorized_keys)</CardTitle>
                <CardDescription>Alterações exigem PIN de modo elevado.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={handleSshSubmit} className="flex gap-2">
                  <Input
                    placeholder="ssh-ed25519 AAAA... comentario"
                    value={sshKey}
                    onChange={(e) => setSshKey(e.target.value)}
                    className="font-mono text-xs"
                  />
                  <Button type="submit" size="sm" className="h-9" disabled={addSsh.isPending}>
                    <Plus className="h-4 w-4" />
                  </Button>
                </form>

                <div className="space-y-2">
                  {data?.sshKeys.map((k) => (
                    <div
                      key={`${k.index}-${k.preview}`}
                      className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 font-mono text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">{k.type}</Badge>
                          <span className="truncate font-semibold">{k.comment}</span>
                        </div>
                        <div className="truncate text-muted-foreground">{k.preview}</div>
                      </div>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        disabled={delSsh.isPending || addSsh.isPending}
                        onClick={async () => {
                          if (await confirm(`Remover chave SSH "${k.comment}"?`)) {
                            delSsh.mutate(k.index);
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                  {!data?.sshKeys.length && (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      Nenhuma chave encontrada em authorized_keys.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <CardTitle>Logins Recentes (last)</CardTitle>
                <div className="relative w-full sm:w-48">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={loginSearch}
                    onChange={(e) => setLoginSearch(e.target.value)}
                    placeholder="Filtrar usuário/IP..."
                    aria-label="Filtrar logins recentes"
                    className="h-7 pl-8 font-mono text-xs"
                  />
                </div>
              </CardHeader>
              <CardContent>
                {!filteredLogins.length ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">Sem histórico disponível.</p>
                ) : (
                  <>
                    <div className="space-y-1.5 font-mono text-xs">
                      {loginsPagination.pageItems.map((l, idx) => (
                        <div key={`${l.user}-${l.startedAt}-${idx}`} className="rounded border bg-muted/20 px-2.5 py-1.5">
                          <strong>{l.user}</strong> · {l.tty} ·{' '}
                          <span className="text-sky-400">{l.host}</span> ·{' '}
                          <span className="text-muted-foreground">{l.startedAt}</span>
                        </div>
                      ))}
                    </div>
                    <DataTablePagination
                      page={loginsPagination.page}
                      pageSize={loginsPagination.pageSize}
                      total={loginsPagination.total}
                      onPageChange={loginsPagination.setPage}
                      onPageSizeChange={loginsPagination.setPageSize}
                      hideWhenSinglePage
                    />
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="intrusions" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ShieldAlert className="h-4 w-4 text-amber-500" />
                    Tentativas de Brute-Force SSH (/var/log/auth.log)
                  </CardTitle>
                  <CardDescription>
                    IPs com falhas de autenticação SSH recentes. Bloqueie qualquer IP direto no UFW com 1 clique.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-52">
                    <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={intrusionSearch}
                      onChange={(e) => setIntrusionSearch(e.target.value)}
                      placeholder="Filtrar IP ou usuário..."
                      aria-label="Filtrar intrusões SSH"
                      className="h-8 pl-8 font-mono text-xs"
                    />
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void intrusionsQuery.refetch()}>
                    <RefreshCw className={`h-3.5 w-3.5 ${intrusionsQuery.isFetching ? 'animate-spin' : ''}`} /> Atualizar
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {intrusionsQuery.isError ? (
                  <QueryErrorCard
                    error={intrusionsQuery.error}
                    title="Erro ao analisar auth.log e Fail2Ban"
                    onRetry={() => void intrusionsQuery.refetch()}
                    isRetrying={intrusionsQuery.isFetching}
                  />
                ) : intrusionsQuery.isLoading ? (
                  <Skeleton className="h-40 w-full" />
                ) : !filteredIntrusions.length ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Nenhuma tentativa suspeita encontrada para os filtros atuais.
                  </p>
                ) : (
                  <>
                    <div className="space-y-1.5 font-mono text-xs">
                      {intrusionsPagination.pageItems.map((item) => (
                        <div
                          key={item.ip}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold">{item.ip}</span>
                              <Badge variant={item.attempts >= 10 ? 'destructive' : 'warning'}>
                                {item.attempts} tentativa(s)
                              </Badge>
                              {item.banned && <Badge variant="secondary">Banido no UFW</Badge>}
                            </div>
                            <div className="truncate text-[11px] text-muted-foreground">
                              Usuários: {item.users.join(', ')} · Última: {item.lastSeen}
                            </div>
                          </div>
                          {!item.banned && (
                            <Button
                              size="sm"
                              variant="destructive"
                              className="h-7 px-2 text-xs"
                              disabled={banIpMutation.isPending}
                              onClick={async () => {
                                if (await confirm(`Bloquear todo tráfego do IP ${item.ip} no UFW?`)) {
                                  banIpMutation.mutate(item.ip);
                                }
                              }}
                            >
                              <Ban className="h-3 w-3" /> Banir IP (PIN)
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                    <DataTablePagination
                      page={intrusionsPagination.page}
                      pageSize={intrusionsPagination.pageSize}
                      total={intrusionsPagination.total}
                      onPageChange={intrusionsPagination.setPage}
                      onPageSizeChange={intrusionsPagination.setPageSize}
                    />
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between text-sm">
                  <span>Fail2Ban Jails</span>
                  <Badge variant={intrusionsQuery.data?.fail2banInstalled ? 'success' : 'secondary'}>
                    {intrusionsQuery.data?.fail2banInstalled ? 'Instalado' : 'Não instalado'}
                  </Badge>
                </CardTitle>
                <CardDescription>
                  Você pode instalar o pacote <code>fail2ban</code> em Pacotes APT se desejar bloqueio automático adicional.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {!intrusionsQuery.data?.fail2banJails.length ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    Nenhuma jail Fail2Ban ativa neste host.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {intrusionsQuery.data.fail2banJails.map((jail) => {
                      const isExpanded = Boolean(expandedJails[jail.name]);
                      const visibleIps = isExpanded ? jail.bannedIps : jail.bannedIps.slice(0, 30);
                      const hiddenCount = jail.bannedIps.length - visibleIps.length;
                      return (
                        <div key={jail.name} className="space-y-2 rounded-lg border p-3 font-mono text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <strong>{jail.name}</strong>
                            <span className="text-muted-foreground">
                              Banidos agora: {jail.currentlyBanned} · Total: {jail.totalBanned}
                            </span>
                          </div>
                          <form
                            className="flex flex-wrap gap-1.5"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const ip = (f2bBanInputs[jail.name] ?? '').trim();
                              if (ip) banF2bMutation.mutate({ jail: jail.name, ip });
                            }}
                          >
                            <Input
                              value={f2bBanInputs[jail.name] ?? ''}
                              onChange={(e) =>
                                setF2bBanInputs((prev) => ({ ...prev, [jail.name]: e.target.value }))
                              }
                              placeholder="Banir IP manualmente (ex: 1.2.3.4)"
                              className="h-7 max-w-xs font-mono text-[11px]"
                            />
                            <Button
                              type="submit"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px]"
                              disabled={banF2bMutation.isPending || !(f2bBanInputs[jail.name] ?? '').trim()}
                            >
                              <Ban className="h-3 w-3" /> Banir (PIN)
                            </Button>
                          </form>
                          <div className="flex flex-wrap gap-1.5">
                            {visibleIps.map((ip) => (
                              <Button
                                key={ip}
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-[11px]"
                                disabled={unbanF2bMutation.isPending}
                                onClick={() => unbanF2bMutation.mutate({ jail: jail.name, ip })}
                              >
                                {ip} ×
                              </Button>
                            ))}
                            {hiddenCount > 0 && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="h-6 px-2 text-[11px]"
                                onClick={() =>
                                  setExpandedJails((prev) => ({ ...prev, [jail.name]: true }))
                                }
                              >
                                +{hiddenCount} IPs
                              </Button>
                            )}
                            {isExpanded && jail.bannedIps.length > 30 && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[11px]"
                                onClick={() =>
                                  setExpandedJails((prev) => ({ ...prev, [jail.name]: false }))
                                }
                              >
                                Recolher
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="posture" className="space-y-4">
            {postureQuery.isError ? (
              <QueryErrorCard
                error={postureQuery.error}
                title="Erro ao auditar postura de segurança do host"
                onRetry={() => void postureQuery.refetch()}
                isRetrying={postureQuery.isFetching}
              />
            ) : postureQuery.isLoading ? (
              <Skeleton className="h-56 w-full" />
            ) : (
              <div className="space-y-4">
                {postureQuery.data && postureQuery.data.warnings.length > 0 && (
                  <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300">
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="h-4 w-4" /> Recomendações de Hardening
                    </div>
                    <ul className="list-disc space-y-1 pl-5">
                      {postureQuery.data.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid items-start gap-4 lg:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <ShieldCheck className="h-4 w-4 text-primary" /> Configuração OpenSSH & UFW
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Leitura direta de <code>/etc/ssh/sshd_config</code> e políticas padrão do UFW.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2 font-mono text-xs">
                      {[
                        { label: 'Porta SSH (Port)', val: postureQuery.data?.sshPort ?? '22' },
                        { label: 'PermitRootLogin', val: postureQuery.data?.permitRootLogin ?? '—' },
                        { label: 'PasswordAuthentication', val: postureQuery.data?.passwordAuthentication ?? '—' },
                        { label: 'PubkeyAuthentication', val: postureQuery.data?.pubkeyAuthentication ?? '—' },
                        { label: 'UFW Padrão Entrada', val: postureQuery.data?.ufwDefaultIncoming ?? '—' },
                        { label: 'UFW Padrão Saída', val: postureQuery.data?.ufwDefaultOutgoing ?? '—' },
                      ].map((row) => (
                        <div key={row.label} className="flex items-center justify-between gap-2 rounded border px-3 py-2">
                          <span className="text-muted-foreground">{row.label}</span>
                          <Badge variant="outline" className="font-mono">
                            {row.val}
                          </Badge>
                        </div>
                      ))}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2 text-sm">
                        <Users className="h-4 w-4 text-primary" /> Usuários Linux com Shell Interativo
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Auditoria de contas com acesso de login em <code>/etc/passwd</code> e privilégios <code>sudo</code>.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {!postureQuery.data?.loginUsers.length ? (
                        <p className="py-4 text-center text-xs text-muted-foreground">
                          Nenhum usuário listado neste ambiente.
                        </p>
                      ) : (
                        <div className="space-y-2 font-mono text-xs">
                          {postureQuery.data.loginUsers.map((u) => (
                            <div
                              key={u.username}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <strong className="text-foreground">{u.username}</strong>
                                  <span className="text-[11px] text-muted-foreground">uid={u.uid}</span>
                                  {u.isSudo && <Badge variant="warning">sudo</Badge>}
                                </div>
                                <div className="truncate text-[11px] text-muted-foreground">
                                  {u.home} · {u.shell}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="diag">
            <Card>
              <CardHeader>
                <CardTitle>Diagnóstico Rápido de Rede & TLS</CardTitle>
                <CardDescription>
                  Teste ping, DNS (dig), abertura de porta TCP ou inspecione certificados SSL/TLS diretamente da VM.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={handleDiagSubmit} className="flex flex-wrap gap-2">
                  <select
                    aria-label="Ferramenta de diagnóstico"
                    value={diagTool}
                    onChange={(e) => setDiagTool(e.target.value as 'ping' | 'dig' | 'tcp' | 'tls')}
                    className="h-9 rounded-md border border-input bg-background px-3 text-xs font-mono"
                  >
                    <option value="ping">ping -c 4</option>
                    <option value="dig">dig (DNS)</option>
                    <option value="tcp">Teste Porta TCP</option>
                    <option value="tls">Inspecionar Certificado TLS/SSL</option>
                  </select>
                  <Input
                    value={diagTarget}
                    onChange={(e) => setDiagTarget(e.target.value)}
                    placeholder="IP ou domínio (ex: luisfelipe.dpdns.org)"
                    className="max-w-sm font-mono text-xs"
                  />
                  {(diagTool === 'tcp' || diagTool === 'tls') && (
                    <Input
                      type="number"
                      min={1}
                      max={65535}
                      value={diagPort}
                      onChange={(e) => setDiagPort(e.target.value)}
                      placeholder="443"
                      aria-label="Porta TCP/TLS"
                      className="w-24 font-mono text-xs"
                    />
                  )}
                  <Button type="submit" size="sm" className="h-9" disabled={diagMutation.isPending}>
                    <Play className="h-3.5 w-3.5" />
                    Executar
                  </Button>
                </form>

                {diagOutput && (
                  <pre className="max-h-72 overflow-auto rounded-lg border bg-black p-3 font-mono text-xs text-emerald-300">
                    {diagOutput}
                  </pre>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
