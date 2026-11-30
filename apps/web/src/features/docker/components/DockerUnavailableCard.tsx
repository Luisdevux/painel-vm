import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Container, Download, Info, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { DockerOverview } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { queryKeys } from '@/core/query/query-client';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';

export function DockerUnavailableCard({ overview }: { overview?: DockerOverview }) {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const [installing, setInstalling] = useState(false);
  const [installLog, setInstallLog] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const mountedRef = useRef(true);
  const logRef = useRef<HTMLPreElement | null>(null);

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
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [installLog]);

  const handleInstallDocker = async () => {
    if (
      !(await confirm({
        title: 'Instalar Docker Engine nesta VM?',
        description: 'Executa apt-get install docker.io docker-compose-v2, habilita o serviço e adiciona ubuntu ao grupo docker.',
        confirmLabel: 'Instalar Docker',
        variant: 'default',
      }))
    ) {
      return;
    }
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }

    setInstalling(true);
    setInstallLog('Iniciando instalação do Docker Engine via stream APT...\n');

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/api/host/packages/stream?action=install-docker`);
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
          setInstallLog((prev) => `${prev}${msg.data}`);
        } else if (msg.type === 'error') {
          setInstallLog((prev) => `${prev}\n[ERRO] ${msg.message ?? 'Falha na instalação'}\n`);
          toast.error(msg.message ?? 'Falha ao instalar Docker Engine.');
          setInstalling(false);
        } else if (msg.type === 'exit') {
          setInstalling(false);
          if (msg.ok) {
            toast.success('Docker Engine instalado! Reinicie o serviço vmcontrol em Systemd para ativar o grupo docker.');
            void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
          } else {
            toast.error('Instalação do Docker finalizou com erro. Verifique os logs abaixo.');
          }
        }
      } catch {
        // noop
      }
    };
    ws.onerror = () => {
      if (!mountedRef.current) return;
      setInstalling(false);
      toast.error('Conexão WebSocket interrompida durante a instalação.');
    };
    ws.onclose = () => {
      wsRef.current = null;
      if (mountedRef.current) setInstalling(false);
    };
  };

  return (
    <Card className="border-dashed">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Container className="h-5 w-5 text-muted-foreground" />
            <CardTitle className="text-base">Docker Engine não detectado neste host</CardTitle>
            <Badge variant="secondary" className="font-mono text-[10px]">
              {overview?.socketPath ?? '/var/run/docker.sock'}
            </Badge>
          </div>
          <CardDescription className="mt-1">
            {overview?.error ??
              'O socket do Docker Engine não está disponível nesta máquina. Você pode instalar o Docker Engine + Compose v2 diretamente com 1 clique sem abrir SSH.'}
          </CardDescription>
        </div>
        <Button size="sm" disabled={installing} onClick={() => void handleInstallDocker()}>
          {installing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          {installing ? 'Instalando Docker...' : 'Instalar Docker Engine (PIN)'}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 text-xs text-muted-foreground">
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <p>
            O painel mantém suporte completo simultâneo para <strong>Kubernetes (K3s)</strong> e{' '}
            <strong>Docker Engine + Compose</strong>. A instalação executa <code>apt-get install docker.io docker-compose-v2</code>,
            habilita o serviço <code>docker</code> e adiciona <code>ubuntu</code> ao grupo <code>docker</code>.
          </p>
        </div>
        {installLog && (
          <pre
            ref={logRef}
            className="max-h-64 overflow-auto rounded-lg border bg-black p-3 font-mono text-[11px] text-emerald-300"
          >
            {installLog}
          </pre>
        )}
      </CardContent>
    </Card>
  );
}
