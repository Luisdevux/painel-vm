import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { KeyRound, Lock, RotateCw } from 'lucide-react';
import { useSudo } from '@/app/providers/SudoProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';

export interface TerminalTabHandle {
  sendInput: (text: string) => void;
  clear: () => void;
  focus: () => void;
  fit: () => void;
}

interface TerminalTabViewProps {
  asRoot: boolean;
  visible: boolean;
  fullscreen?: boolean;
}

type ConnState = 'locked' | 'connecting' | 'connected' | 'closed' | 'error';

export const TerminalTabView = forwardRef<TerminalTabHandle, TerminalTabViewProps>(
  function TerminalTabView({ asRoot, visible, fullscreen = false }, ref) {
    const { data: session } = useAuthSession();
    const { requestSudo } = useSudo();
    const sudoUnlocked = isSudoValid(session);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const termRef = useRef<Terminal | null>(null);
    const fitRef = useRef<FitAddon | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const requestSudoRef = useRef(requestSudo);
    requestSudoRef.current = requestSudo;

    // Latch: uma vez desbloqueado e conectado, expiração posterior do PIN NÃO derruba a sessão PTY nem limpa o scrollback
    const [sessionStarted, setSessionStarted] = useState(sudoUnlocked);
    const [connState, setConnState] = useState<ConnState>(sudoUnlocked ? 'connecting' : 'locked');
    const [reconnectKey, setReconnectKey] = useState(0);

    useEffect(() => {
      if (sudoUnlocked && !sessionStarted) {
        setSessionStarted(true);
      }
    }, [sudoUnlocked, sessionStarted]);

    const sendResize = () => {
      const term = termRef.current;
      const fit = fitRef.current;
      const ws = wsRef.current;
      if (!term || !fit) return;
      try {
        fit.fit();
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch {
        // Elemento oculto
      }
    };

    const handleReconnect = async () => {
      if (!sudoUnlocked) {
        const unlocked = await requestSudoRef.current();
        if (!unlocked) return;
      }
      setSessionStarted(true);
      setReconnectKey((k) => k + 1);
    };

    useImperativeHandle(ref, () => ({
      sendInput: (text: string) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'input', data: text }));
        }
        termRef.current?.focus();
      },
      clear: () => termRef.current?.clear(),
      focus: () => termRef.current?.focus(),
      fit: () => sendResize(),
    }));

    useEffect(() => {
      if (!sessionStarted) {
        setConnState('locked');
        return;
      }

      const el = containerRef.current;
      if (!el) return;

      let active = true;
      const term = new Terminal({
        cursorBlink: true,
        fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: window.innerWidth < 640 ? 12 : 13,
        lineHeight: 1.35,
        theme: {
          background: '#09090b',
          foreground: '#f4f4f5',
          cursor: asRoot ? '#f59e0b' : '#10b981',
          selectionBackground: 'rgba(56, 189, 248, 0.3)',
        },
      });
      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(el);
      fitAddon.fit();

      termRef.current = term;
      fitRef.current = fitAddon;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/api/host/terminal?asRoot=${asRoot ? 'true' : 'false'}&cols=${term.cols}&rows=${term.rows}`;

      setConnState('connecting');
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setConnState('connected');
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            data?: string;
            shell?: string;
            asRoot?: boolean;
            code?: number | string;
            message?: string;
          };
          if (msg.type === 'output' && typeof msg.data === 'string') {
            term.write(msg.data);
          } else if (msg.type === 'ready') {
            term.writeln(
              `\x1b[90m[conectado · ${msg.asRoot ? 'ROOT (elevado)' : 'ubuntu'} · ${msg.shell ?? 'bash'}]\x1b[0m`,
            );
          } else if (msg.type === 'error') {
            setConnState('error');
            term.writeln(`\r\n\x1b[31m[erro] ${msg.message ?? 'Falha de conexão'}\x1b[0m`);
            if (msg.code === 'SUDO_REQUIRED') {
              void requestSudoRef.current().then((unlocked) => {
                if (active && unlocked) {
                  setReconnectKey((k) => k + 1);
                }
              });
            }
          } else if (msg.type === 'exit') {
            setConnState('closed');
            term.writeln(`\r\n\x1b[33m[sessão encerrada · código ${msg.code ?? 0}]\x1b[0m`);
          }
        } catch {
          term.write(String(event.data));
        }
      };

      ws.onerror = () => {
        if (!active) return;
        setConnState('error');
      };

      ws.onclose = () => {
        if (!active) return;
        setConnState((prev) => (prev === 'error' ? 'error' : 'closed'));
      };

      const dataDisp = term.onData((data) => {
        if (active && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'input', data }));
        }
      });

      const resizeObserver = new ResizeObserver(() => {
        if (!active) return;
        try {
          fitAddon.fit();
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
          }
        } catch {
          // Elemento oculto
        }
      });
      resizeObserver.observe(el);

      return () => {
        active = false;
        resizeObserver.disconnect();
        dataDisp.dispose();
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
        term.dispose();
        termRef.current = null;
        fitRef.current = null;
        wsRef.current = null;
      };
    }, [asRoot, reconnectKey, sessionStarted]);

    useEffect(() => {
      if (visible && sessionStarted && fitRef.current) {
        const id = window.setTimeout(() => {
          sendResize();
          termRef.current?.focus();
        }, 60);
        return () => window.clearTimeout(id);
      }
    }, [visible, fullscreen, sessionStarted]);

    return (
      <div className={visible ? 'flex h-full flex-col' : 'hidden'}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs">
          <div className="flex items-center gap-2">
            <Badge
              variant={
                connState === 'connected'
                  ? 'success'
                  : connState === 'connecting'
                    ? 'info'
                    : connState === 'locked'
                      ? 'warning'
                      : 'destructive'
              }
            >
              {connState === 'connected'
                ? 'Conectado'
                : connState === 'connecting'
                  ? 'Conectando...'
                  : connState === 'locked'
                    ? 'PIN Bloqueado'
                    : connState === 'error'
                      ? 'Erro'
                      : 'Desconectado'}
            </Badge>
            <span className="font-mono text-muted-foreground">
              {asRoot ? 'Sessão privilegiada (root)' : 'Sessão padrão (ubuntu)'}
            </span>
          </div>

          {sessionStarted ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-xs"
              onClick={() => void handleReconnect()}
            >
              <RotateCw className="h-3 w-3" />
              {sudoUnlocked ? 'Reconectar' : 'Desbloquear e Reconectar'}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-6 gap-1 px-2 text-xs"
              onClick={() => void handleReconnect()}
            >
              <KeyRound className="h-3 w-3" />
              Desbloquear PIN
            </Button>
          )}
        </div>

        {!sessionStarted ? (
          <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center gap-3 bg-[#09090b] p-6 text-center text-zinc-300">
            <div className="rounded-full border border-amber-500/30 bg-amber-500/10 p-3 text-amber-400">
              <Lock className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium text-zinc-100">Terminal protegido pelo PIN pessoal</p>
              <p className="max-w-sm text-xs text-zinc-400">
                Desbloqueie sua sessão Sudo para abrir o shell PTY nativo na VM sem sair do painel.
              </p>
            </div>
            <Button size="sm" onClick={() => void handleReconnect()}>
              <KeyRound className="h-3.5 w-3.5" />
              Desbloquear e Conectar
            </Button>
          </div>
        ) : (
          <div
            ref={containerRef}
            className={`flex-1 bg-[#09090b] p-2 ${fullscreen ? 'min-h-0' : 'min-h-[420px] sm:min-h-[460px]'}`}
          />
        )}
      </div>
    );
  },
);
