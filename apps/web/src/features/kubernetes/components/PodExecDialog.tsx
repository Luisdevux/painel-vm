import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { K8sPod } from '@vmcontrol/shared';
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
  const [container, setContainer] = useState('');
  const [shell, setShell] = useState<'sh' | 'bash' | 'ash'>('sh');
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed' | 'error'>('connecting');
  const elRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (pod) setContainer(pod.containers[0]?.name ?? '');
  }, [pod]);

  useEffect(() => {
    if (!pod || !elRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 13,
      theme: { background: '#09090b', foreground: '#f4f4f5' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(elRef.current);
    fit.fit();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({ ns: pod.namespace, pod: pod.name, shell });
    if (container) q.set('container', container);

    setStatus('connecting');
    const ws = new WebSocket(`${proto}//${window.location.host}/api/k8s/exec?${q.toString()}`);

    ws.onopen = () => setStatus('connected');
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data)) as { type?: string; data?: string; message?: string };
        if (msg.type === 'output' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'ready') {
          term.writeln(`\x1b[90m[exec conectado: ${pod.namespace}/${pod.name} (${shell})]\x1b[0m`);
        } else if (msg.type === 'error') {
          setStatus('error');
          term.writeln(`\r\n\x1b[31m[erro] ${msg.message ?? 'Falha no exec'}\x1b[0m`);
        } else if (msg.type === 'exit') {
          setStatus('closed');
          term.writeln('\r\n\x1b[33m[sessão encerrada]\x1b[0m');
        }
      } catch {
        term.write(String(e.data));
      }
    };
    ws.onerror = () => setStatus('error');
    ws.onclose = () => setStatus((p) => (p === 'error' ? 'error' : 'closed'));

    const disp = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'input', data }));
    });
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // noop
      }
    });
    ro.observe(elRef.current);

    return () => {
      ro.disconnect();
      disp.dispose();
      ws.close();
      term.dispose();
    };
  }, [pod, container, shell]);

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
              value={container}
              onChange={(e) => setContainer(e.target.value)}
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

        <div ref={elRef} className="flex-1 overflow-hidden rounded-lg border bg-[#09090b] p-2" />
      </DialogContent>
    </Dialog>
  );
}
