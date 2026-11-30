import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  KeyRound,
  Network,
  Play,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  TerminalSquare,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { NetworkOverviewResponse } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { hostApi } from '../api/host.api';

export function NetworkSecurityPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: queryKeys.host.network,
    queryFn: hostApi.getNetwork,
  });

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

  // SSH Key form
  const [sshKey, setSshKey] = useState('');

  // Diagnostics form
  const [diagTool, setDiagTool] = useState<'ping' | 'dig'>('ping');
  const [diagTarget, setDiagTarget] = useState('1.1.1.1');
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
    diagMutation.mutate({ tool: diagTool, target: diagTarget.trim() });
  };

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

      {isLoading ? (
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
            <TabsTrigger value="diag" className="gap-1.5">
              <TerminalSquare className="h-3.5 w-3.5" /> Diagnóstico
            </TabsTrigger>
          </TabsList>

          <TabsContent value="ports" className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle>Portas em Escuta ({data?.ports.length ?? 0})</CardTitle>
                  <CardDescription>Sockets TCP/UDP ativos no host via ss -tulpn</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {!data?.ports.length ? (
                    <p className="p-6 text-center text-xs text-muted-foreground">
                      Nenhuma porta listada neste ambiente.
                    </p>
                  ) : (
                    <div className="max-h-96 overflow-auto">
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
                          {data.ports.map((p, idx) => (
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
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Interfaces de Rede</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {data?.interfaces.map((iface) => (
                    <div key={iface.name} className="rounded-lg border p-3 font-mono text-xs">
                      <div className="flex items-center justify-between">
                        <strong>{iface.name}</strong>
                        {iface.internal && <Badge variant="secondary">loopback</Badge>}
                      </div>
                      <div className="mt-1 space-y-0.5 text-muted-foreground">
                        {iface.addresses.map((a, idx) => (
                          <div key={idx}>{a.cidr ?? a.address}</div>
                        ))}
                      </div>
                    </div>
                  ))}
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
                <form
                  onSubmit={handleUfwSubmit}
                  className="grid gap-2 sm:grid-cols-[105px_120px_95px_160px_1fr_auto]"
                >
                  <select
                    value={ufwAction}
                    onChange={(e) => setUfwAction(e.target.value as typeof ufwAction)}
                    className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="allow">ALLOW</option>
                    <option value="deny">DENY</option>
                    <option value="limit">LIMIT</option>
                  </select>
                  <Input
                    placeholder="Porta (25565)"
                    value={ufwPort}
                    onChange={(e) => setUfwPort(e.target.value)}
                    className="font-mono text-xs"
                  />
                  <select
                    value={ufwProto}
                    onChange={(e) => setUfwProto(e.target.value as typeof ufwProto)}
                    className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="tcp">TCP</option>
                    <option value="udp">UDP</option>
                    <option value="any">TCP/UDP</option>
                  </select>
                  <Input
                    placeholder="Origem IP/CIDR (opc.)"
                    value={ufwFromIp}
                    onChange={(e) => setUfwFromIp(e.target.value)}
                    className="font-mono text-xs"
                  />
                  <Input
                    placeholder="Comentário opcional"
                    value={ufwComment}
                    onChange={(e) => setUfwComment(e.target.value)}
                  />
                  <Button type="submit" size="sm" className="h-9" disabled={addUfw.isPending}>
                    <Plus className="h-4 w-4" /> Regra
                  </Button>
                </form>

                {data?.ufw.rules.length ? (
                  <div className="space-y-2">
                    {data.ufw.rules.map((r) => (
                      <div
                        key={r.number}
                        className="flex items-center justify-between rounded-lg border px-3 py-2 font-mono text-xs"
                      >
                        <div className="flex items-center gap-3">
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
                ) : (
                  <pre className="rounded-lg bg-muted/40 p-3 font-mono text-xs text-muted-foreground">
                    {data?.ufw.raw || 'Sem regras UFW.'}
                  </pre>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="ssh" className="grid gap-4 lg:grid-cols-2">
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
              <CardHeader>
                <CardTitle>Logins Recentes (last)</CardTitle>
              </CardHeader>
              <CardContent>
                {!data?.recentLogins.length ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">Sem histórico disponível.</p>
                ) : (
                  <div className="max-h-80 space-y-1.5 overflow-auto font-mono text-xs">
                    {data.recentLogins.map((l, idx) => (
                      <div key={idx} className="rounded border bg-muted/20 px-2.5 py-1.5">
                        <strong>{l.user}</strong> · {l.tty} ·{' '}
                        <span className="text-sky-400">{l.host}</span> ·{' '}
                        <span className="text-muted-foreground">{l.startedAt}</span>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="intrusions" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ShieldAlert className="h-4 w-4 text-amber-500" />
                    Tentativas de Brute-Force SSH (/var/log/auth.log)
                  </CardTitle>
                  <CardDescription>
                    IPs com falhas de autenticação SSH recentes. Bloqueie qualquer IP direto no UFW com 1 clique.
                  </CardDescription>
                </div>
                <Button size="sm" variant="outline" onClick={() => void intrusionsQuery.refetch()}>
                  <RefreshCw className="h-3.5 w-3.5" /> Atualizar
                </Button>
              </CardHeader>
              <CardContent>
                {intrusionsQuery.isLoading ? (
                  <Skeleton className="h-40 w-full" />
                ) : !intrusionsQuery.data?.sshFailedAttempts.length ? (
                  <p className="py-6 text-center text-xs text-muted-foreground">
                    Nenhuma tentativa suspeita recente encontrada em /var/log/auth.log.
                  </p>
                ) : (
                  <div className="max-h-96 space-y-1.5 overflow-auto font-mono text-xs">
                    {intrusionsQuery.data.sshFailedAttempts.map((item) => (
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
                    {intrusionsQuery.data.fail2banJails.map((jail) => (
                      <div key={jail.name} className="space-y-2 rounded-lg border p-3 font-mono text-xs">
                        <div className="flex items-center justify-between">
                          <strong>{jail.name}</strong>
                          <span className="text-muted-foreground">
                            Banidos agora: {jail.currentlyBanned} · Total: {jail.totalBanned}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {jail.bannedIps.map((ip) => (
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
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="diag">
            <Card>
              <CardHeader>
                <CardTitle>Diagnóstico Rápido de Rede</CardTitle>
                <CardDescription>Executa ping ou dig direto a partir da VM Oracle.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={handleDiagSubmit} className="flex flex-wrap gap-2">
                  <select
                    value={diagTool}
                    onChange={(e) => setDiagTool(e.target.value as 'ping' | 'dig')}
                    className="h-9 rounded-md border border-input bg-background px-3 text-xs font-mono"
                  >
                    <option value="ping">ping -c 4</option>
                    <option value="dig">dig</option>
                  </select>
                  <Input
                    value={diagTarget}
                    onChange={(e) => setDiagTarget(e.target.value)}
                    placeholder="IP ou domínio (ex: 1.1.1.1, luisfelipe.dpdns.org)"
                    className="max-w-sm font-mono text-xs"
                  />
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
