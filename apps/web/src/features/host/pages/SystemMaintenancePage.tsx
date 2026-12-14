import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Cpu,
  HardDrive,
  Package,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Save,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { useSystemStatus } from '@/features/overview/hooks/use-overview';
import { hostApi } from '../api/host.api';

export function SystemMaintenancePage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: session } = useAuthSession();
  const { data: sysStatus } = useSystemStatus();

  const [newHostname, setNewHostname] = useState('');
  const [newTimezone, setNewTimezone] = useState('');
  const [hostsText, setHostsText] = useState('');
  const [hostsLoaded, setHostsLoaded] = useState(false);
  const [swapSizeGb, setSwapSizeGb] = useState('8');
  const [dmesgOnlyErrors, setDmesgOnlyErrors] = useState(false);
  const [confirmHost, setConfirmHost] = useState('');

  const sysInfoQuery = useQuery({
    queryKey: queryKeys.host.systemInfo,
    queryFn: hostApi.getSystemInfo,
  });

  const packagesQuery = useQuery({
    queryKey: queryKeys.host.packages,
    queryFn: hostApi.getPackages,
    staleTime: 60_000,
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
  const parsedSwapGb = swapSizeGb.trim() === '' ? Number.NaN : Number(swapSizeGb);
  const validSwapGb = Number.isFinite(parsedSwapGb) && parsedSwapGb >= 0 && parsedSwapGb <= 32;
  const resolvedHostname = sysStatus?.hostname ?? sysInfo?.hostname ?? '';

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sistema & Manutenção"
        description="Identidade do servidor, fuso horário, Swapfile, /etc/hosts, Oracle Keep-Alive, logs do kernel (dmesg) e reinicialização."
        actions={
          <Button size="sm" variant="outline" asChild>
            <Link to="/host/packages">
              <Package className="h-3.5 w-3.5" />
              Pacotes APT
            </Link>
          </Button>
        }
      />

      {packagesQuery.data?.rebootRequired && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <div>
            <strong>Reinicialização recomendada (/var/run/reboot-required):</strong> atualizações recentes do Ubuntu
            exigem reboot para ativar o novo kernel/bibliotecas
            {packagesQuery.data.rebootRequiredPackages.length > 0 && (
              <span className="ml-1 font-mono">
                ({packagesQuery.data.rebootRequiredPackages.slice(0, 5).join(', ')}
                {packagesQuery.data.rebootRequiredPackages.length > 5 ? '...' : ''})
              </span>
            )}
            .
          </div>
        </div>
      )}

      <Tabs defaultValue="system" className="space-y-4">
        <TabsList>
          <TabsTrigger value="system" className="gap-1.5">
            <HardDrive className="h-3.5 w-3.5" /> Sistema, Swap &amp; Keep-Alive
          </TabsTrigger>
          <TabsTrigger value="kernel" className="gap-1.5">
            <Terminal className="h-3.5 w-3.5" /> Kernel (dmesg) &amp; Energia
          </TabsTrigger>
        </TabsList>

        {/* ABA SISTEMA, SWAP & KEEP-ALIVE */}
        <TabsContent value="system" className="space-y-4">
          {sysInfoQuery.isError ? (
            <QueryErrorCard
              error={sysInfoQuery.error}
              title="Erro ao carregar informações do sistema"
              onRetry={() => void sysInfoQuery.refetch()}
              isRetrying={sysInfoQuery.isFetching}
            />
          ) : sysInfoQuery.isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {/* Oracle Keep-Alive Control */}
              <Card>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-1.5">
                      <Cpu className="h-4 w-4 text-amber-500" /> Oracle Keep-Alive (DaemonSet K3s)
                      <InfoTip text="Reserva uma pequena fração de CPU/RAM na instância Oracle Always Free para evitar que ela seja marcada como ociosa e suspensa." />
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
                  <CardTitle className="flex items-center gap-1.5 text-sm">
                    Identidade &amp; Fuso Horário do Host
                    <InfoTip text="Define o hostname Linux da VM e o fuso horário usado por tarefas Cron e logs do sistema (ex: America/Sao_Paulo ou UTC)." />
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">
                    Kernel {sysInfo?.kernelRelease ?? '—'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={newHostname}
                      onChange={(e) => setNewHostname(e.target.value)}
                      placeholder="hostname"
                      className="min-w-[160px] flex-1 font-mono text-xs"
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
                  <div className="flex flex-wrap gap-2">
                    <Input
                      value={newTimezone}
                      onChange={(e) => setNewTimezone(e.target.value)}
                      placeholder="America/Sao_Paulo"
                      className="min-w-[160px] flex-1 font-mono text-xs"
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
                  <CardTitle className="flex items-center gap-1.5 text-sm">
                    Gerenciador de Swapfile (/swapfile)
                    <InfoTip text="Swap é memória virtual em disco usada como válvula de escape caso a RAM encha, evitando travamentos (OOM Killer). O /etc/fstab é sincronizado automaticamente." />
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">
                    Uso atual: {formatBytes(sysInfo?.swap.usedBytes ?? 0)} /{' '}
                    {formatBytes(sysInfo?.swap.totalBytes ?? 0)}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      type="number"
                      min={0}
                      max={32}
                      value={swapSizeGb}
                      onChange={(e) => setSwapSizeGb(e.target.value)}
                      className="w-24 font-mono text-xs"
                    />
                    <span className="text-xs text-muted-foreground">GB (0 = desativar)</span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={swapMutation.isPending || !validSwapGb}
                      onClick={async () => {
                        if (!validSwapGb) return;
                        const label =
                          parsedSwapGb === 0
                            ? 'Desativar e remover /swapfile (0 GB)?'
                            : `Recriar /swapfile com ${parsedSwapGb} GB?`;
                        if (await confirm(label)) {
                          swapMutation.mutate();
                        }
                      }}
                    >
                      Aplicar Swap (PIN)
                    </Button>
                  </div>
                  {sysInfo?.sysctlHighlights && sysInfo.sysctlHighlights.length > 0 && (
                    <div className="grid grid-cols-1 gap-1.5 pt-2 font-mono text-[11px] sm:grid-cols-2">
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
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="flex items-center gap-1.5 text-sm">
                      Editor /etc/hosts
                      <InfoTip text="Mapeamento manual de nomes de domínio para IPs locais nesta VM, consultado antes do DNS externo." />
                    </CardTitle>
                    <CardDescription>Resolução DNS local do host Ubuntu</CardDescription>
                  </div>
                  <Button size="sm" disabled={hostsMutation.isPending} onClick={() => hostsMutation.mutate()}>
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
                <CardTitle className="flex flex-wrap items-center gap-2 text-sm">
                  <Terminal className="h-4 w-4" /> Ring Buffer do Kernel (dmesg)
                  <InfoTip text="Mensagens de baixo nível do núcleo Linux. Se um container ou processo sumir de repente, eventos 'Out of Memory (OOM)' aparecerão destacados aqui." />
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
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Atualizar dmesg"
                  onClick={() => void dmesgQuery.refetch()}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${dmesgQuery.isFetching ? 'animate-spin' : ''}`} />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {dmesgQuery.isError ? (
                <QueryErrorCard
                  error={dmesgQuery.error}
                  title="Erro ao ler logs do kernel (dmesg)"
                  onRetry={() => void dmesgQuery.refetch()}
                  isRetrying={dmesgQuery.isFetching}
                />
              ) : (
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
              )}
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
                  {resolvedHostname || '—'}
                </code>
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!session?.isOwner ? (
                <p className="text-xs text-muted-foreground">
                  Apenas o administrador principal (Owner) pode reiniciar a máquina virtual.
                </p>
              ) : (
                <form onSubmit={handleReboot} className="flex flex-wrap items-center gap-2">
                  <Input
                    placeholder={
                      resolvedHostname
                        ? `Digite "${resolvedHostname}" para confirmar`
                        : 'Aguardando hostname da VM...'
                    }
                    value={confirmHost}
                    onChange={(e) => setConfirmHost(e.target.value)}
                    className="max-w-xs font-mono text-xs"
                  />
                  <Button
                    type="submit"
                    variant="destructive"
                    disabled={
                      rebootMutation.isPending ||
                      !resolvedHostname ||
                      confirmHost.trim() !== resolvedHostname
                    }
                  >
                    <ShieldAlert className="h-4 w-4" />
                    Reiniciar VM Agora
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
