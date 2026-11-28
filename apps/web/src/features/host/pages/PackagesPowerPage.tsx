import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Package, Power, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { useSystemStatus } from '@/features/overview/hooks/use-overview';
import { hostApi } from '../api/host.api';

export function PackagesPowerPage() {
  const qc = useQueryClient();
  const { data: sysStatus } = useSystemStatus();
  const [aptLog, setAptLog] = useState<string | null>(null);
  const [confirmHost, setConfirmHost] = useState('');

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: queryKeys.host.packages,
    queryFn: hostApi.getPackages,
  });

  const aptMutation = useMutation({
    mutationFn: (action: 'update' | 'upgrade' | 'autoremove' | 'clean') =>
      hostApi.aptAction({ action }),
    onSuccess: (res, action) => {
      setAptLog(res.output);
      toast.success(`apt-get ${action} finalizado (${Math.round(res.durationMs / 1000)}s).`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.packages });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Falha no apt-get.'),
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

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title="Pacotes APT & Energia"
        description="Atualizações do Ubuntu ARM64 e controle seguro de reinicialização da VM."
      />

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
                : 'Todas as ações de escrita APT exigem PIN.'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              Checar
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={aptMutation.isPending}
              onClick={() => aptMutation.mutate('update')}
            >
              apt update
            </Button>
            <Button
              size="sm"
              disabled={aptMutation.isPending}
              onClick={() => aptMutation.mutate('upgrade')}
            >
              <Download className="h-3.5 w-3.5" />
              apt upgrade
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={aptMutation.isPending}
              onClick={() => aptMutation.mutate('autoremove')}
            >
              <Trash2 className="h-3.5 w-3.5" />
              autoremove
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {isLoading ? (
            <Skeleton className="h-36 w-full" />
          ) : !data?.packages.length ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Nenhuma atualização pendente detectada (rode <code className="font-mono">apt update</code> para sincronizar índices).
            </p>
          ) : (
            <div className="max-h-72 overflow-auto rounded-lg border">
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
                  {data.packages.map((pkg) => (
                    <tr key={pkg.name}>
                      <td className="px-3 py-2 font-semibold">
                        {pkg.name}{' '}
                        {pkg.isSecurity && <Badge variant="warning">security</Badge>}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{pkg.currentVersion}</td>
                      <td className="px-3 py-2 text-emerald-500">{pkg.newVersion}</td>
                      <td className="px-3 py-2 text-muted-foreground">{pkg.repo}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {aptLog && (
            <pre className="max-h-64 overflow-auto rounded-lg border bg-black p-3 font-mono text-xs text-zinc-200">
              {aptLog}
            </pre>
          )}
        </CardContent>
      </Card>

      {/* Zona de Energia / Reboot */}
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
    </div>
  );
}
