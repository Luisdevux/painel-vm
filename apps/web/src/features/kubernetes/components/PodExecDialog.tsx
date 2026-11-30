import { useEffect, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { K8sPod } from '@vmcontrol/shared';
import { useSudo } from '@/app/providers/SudoProvider';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface PodExecDialogProps {
  pod: K8sPod | null;
  onClose: () => void;
}

export function PodExecDialog({ pod, onClose }: PodExecDialogProps) {
  const { requestSudo } = useSudo();
  const [selectedContainer, setSelectedContainer] = useState('');
  const [shell, setShell] = useState<'sh' | 'bash' | 'ash'>('sh');
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed' | 'error'>('connecting');
  const [reconnectKey, setReconnectKey] = useState(0);
  // Callback ref garante que o efeito rode assim que o DialogPortal montar o nó DOM
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);

  // Calcula container válido de forma síncrona evitando conexão duplicada / container de outro pod
  const effectiveContainer = pod
    ? pod.containers.some((c) => c.name === selectedContainer)
      ? selectedContainer
      : (pod.containers[0]?.name ?? '')
    : '';

  useEffect(() => {
    setShell('sh');
  }, [pod?.namespace, pod?.name]);

  useEffect(() => {
    if (!pod || !hostEl) return;

    let active = true;
    const el = hostEl;
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 13,
      theme: { background: '#09090b', foreground: '#f4f4f5' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({
      ns: pod.namespace,
      pod: pod.name,
      shell,
      cols: String(term.cols),
      rows: String(term.rows),
    });
    if (effectiveContainer) q.set('container', effectiveContainer);

    setStatus('connecting');
    const ws = new WebSocket(`${proto}//${window.location.host}/api/k8s/exec?${q.toString()}`);

    const sendResize = () => {
      if (!active) return;
      try {
        fit.fit();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // noop
      }
    };

    ws.onopen = () => {
      if (active) setStatus('connected');
    };
    ws.onmessage = (e) => {
      if (!active) return;
      try {
        const msg = JSON.parse(String(e.data)) as {
          type?: string;
          code?: string;
          data?: string;
          message?: string;
        };
        if (msg.type === 'output' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'ready') {
          sendResize();
          term.focus();
          term.writeln(`\x1b[90m[exec conectado: ${pod.namespace}/${pod.name} (${shell})]\x1b[0m`);
        } else if (msg.type === 'error') {
          setStatus('error');
          term.writeln(`\r\n\x1b[31m[erro] ${msg.message ?? 'Falha no exec'}\x1b[0m`);
          if (msg.code === 'SUDO_REQUIRED') {
            void requestSudo().then((unlocked) => {
              if (active && unlocked) setReconnectKey((k) => k + 1);
            });
          }
        } else if (msg.type === 'exit') {
          setStatus('closed');
          term.writeln('\r\n\x1b[33m[sessão encerrada]\x1b[0m');
        }
      } catch {
        term.write(String(e.data));
      }
    };
    ws.onerror = () => {
      if (active) setStatus('error');
    };
    ws.onclose = () => {
      if (active) setStatus((p) => (p === 'error' ? 'error' : 'closed'));
    };

    const disp = term.onData((data) => {
      if (active && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });
    const ro = new ResizeObserver(() => sendResize());
    ro.observe(el);

    return () => {
      active = false;
      ro.disconnect();
      disp.dispose();
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
      term.dispose();
    };
  }, [pod, hostEl, effectiveContainer, shell, reconnectKey, requestSudo]);

  return (
    <Dialog open={Boolean(pod)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[80vh] max-w-4xl flex-col gap-3">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="font-mono text-sm">
              Exec: {pod?.namespace}/{pod?.name}
            </DialogTitle>
            <Badge variant={status === 'connected' ? 'success' : status === 'error' ? 'destructive' : 'secondary'}>
              {status}
            </Badge>
          </div>
          <DialogDescription>
            Shell nativo via API Kubernetes Exec (PIN obrigatório · shells permitidos: sh, bash, ash).
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          {pod && pod.containers.length > 1 && (
            <select
              value={effectiveContainer}
              onChange={(e) => setSelectedContainer(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
            >
              {pod.containers.map((c) => (
                <option key={c.name} value={c.name}>
                  container: {c.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={shell}
            onChange={(e) => setShell(e.target.value as 'sh' | 'bash' | 'ash')}
            className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
          >
            <option value="sh">sh</option>
            <option value="bash">bash</option>
            <option value="ash">ash</option>
          </select>
        </div>

        <div ref={setHostEl} className="flex-1 overflow-hidden rounded-lg border bg-[#09090b] p-2" />
      </DialogContent>
    </Dialog>
  );
}
