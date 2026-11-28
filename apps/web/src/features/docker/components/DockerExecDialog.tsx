import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { DockerContainer } from '@vmcontrol/shared';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface Props {
  container: DockerContainer | null;
  onClose: () => void;
}

export function DockerExecDialog({ container, onClose }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [shell, setShell] = useState<'sh' | 'bash' | 'ash'>('sh');
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!container || !hostRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 12,
      theme: { background: '#09090b', foreground: '#e4e4e7' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(
      `${proto}://${window.location.host}/api/docker/exec?id=${encodeURIComponent(container.id)}&shell=${shell}`,
    );

    const sendResize = () => {
      fit.fit();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };

    ws.onopen = () => {
      setConnected(true);
      sendResize();
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as { type: string; data?: string; message?: string };
        if (msg.type === 'output' && msg.data) {
          term.write(msg.data);
        } else if (msg.type === 'error' && msg.message) {
          term.writeln(`\r\n\x1b[31m[erro] ${msg.message}\x1b[0m`);
        } else if (msg.type === 'exit') {
          term.writeln('\r\n\x1b[33m[sessão encerrada]\x1b[0m');
        }
      } catch {
        // noop
      }
    };
    ws.onclose = () => setConnected(false);

    const dataDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const onResize = () => sendResize();
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      dataDisposable.dispose();
      ws.close();
      term.dispose();
    };
  }, [container, shell]);

  return (
    <Dialog open={Boolean(container)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2 font-mono text-sm">
                Exec TTY — {container?.name}
                <Badge variant={connected ? 'success' : 'secondary'}>
                  {connected ? 'Conectado' : 'Encerrado'}
                </Badge>
              </DialogTitle>
              <DialogDescription className="font-mono text-xs">
                Docker Engine Exec Hijack (PIN obrigatório, zero shell no host)
              </DialogDescription>
            </div>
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
        </DialogHeader>

        <div ref={hostRef} className="h-[420px] w-full overflow-hidden rounded-md border bg-zinc-950 p-1" />
      </DialogContent>
    </Dialog>
  );
}
