import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { RotateCw, Terminal as TerminalIcon, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface InlineTerminalDrawerProps {
  cwd: string;
  rootMode: boolean;
  onClose: () => void;
}

export function InlineTerminalDrawer({ cwd, rootMode, onClose }: InlineTerminalDrawerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'closed'>('connecting');
  const [reconnectSeq, setReconnectSeq] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 12,
      theme: {
        background: '#09090b',
        foreground: '#e4e4e7',
        cursor: '#38bdf8',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    setStatus('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({
      cwd,
      rootMode: rootMode ? 'true' : 'false',
      asRoot: rootMode ? 'true' : 'false',
      cols: String(term.cols || 100),
      rows: String(term.rows || 14),
    });

    const ws = new WebSocket(`${proto}//${window.location.host}/api/host/terminal?${q.toString()}`);

    ws.onopen = () => setStatus('connected');
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data)) as { type?: string; data?: string; message?: string };
        if (msg.type === 'output' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'error' && msg.message) {
          term.writeln(`\r\n\x1b[31m[Erro] ${msg.message}\x1b[0m`);
        }
      } catch {
        // noop
      }
    };
    ws.onclose = () => {
      setStatus('closed');
      term.writeln('\r\n\x1b[33m[Sessão encerrada]\x1b[0m');
    };

    const dataDisp = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }));
      }
    });

    const handleResize = () => {
      try {
        fit.fit();
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // noop
      }
    };

    const ro = new ResizeObserver(handleResize);
    ro.observe(el);

    return () => {
      ro.disconnect();
      dataDisp.dispose();
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.close();
      term.dispose();
    };
  }, [cwd, rootMode, reconnectSeq]);

  return (
    <div className="overflow-hidden rounded-lg border bg-[#09090b]">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2 font-mono text-zinc-300">
          <TerminalIcon className="h-3.5 w-3.5 text-sky-400" />
          <span>Terminal acoplado:</span>
          <span className="truncate text-sky-300">{cwd}</span>
          <Badge variant={status === 'connected' ? 'success' : 'secondary'} className="text-[10px]">
            {status === 'connected' ? 'Ativo' : status === 'connecting' ? 'Conectando...' : 'Encerrado'}
          </Badge>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6 text-zinc-400 hover:text-white"
            title="Reconectar nesta pasta"
            onClick={() => setReconnectSeq((n) => n + 1)}
          >
            <RotateCw className="h-3 w-3" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-6 w-6 text-zinc-400 hover:text-white"
            title="Fechar terminal"
            onClick={onClose}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
      <div ref={containerRef} className="h-56 w-full p-2" />
    </div>
  );
}
