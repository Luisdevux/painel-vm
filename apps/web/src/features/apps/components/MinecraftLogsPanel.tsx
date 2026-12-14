import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, RotateCw, Search, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const MAX_LOG_LINES = 500;

function stripAnsi(line: string): string {
  return line.replace(ANSI_ESCAPE_RE, '');
}

interface MinecraftLogsPanelProps {
  podNs?: string;
  podName?: string | null;
  containerName?: string;
}

/**
 * Componente isolado para stream WS de logs do pod Minecraft.
 * Mantém seu próprio estado para não re-renderizar a lista de mods/configs da página pai a cada linha de log.
 */
export function MinecraftLogsPanel({ podNs, podName, containerName }: MinecraftLogsPanelProps) {
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [logSeq, setLogSeq] = useState(0);
  const [logsConnected, setLogsConnected] = useState(false);
  const [autoScrollLogs, setAutoScrollLogs] = useState(true);
  const [logFilter, setLogFilter] = useState('');
  const [reconnectNonce, setReconnectNonce] = useState(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!podNs || !podName) {
      setLogsConnected(false);
      return;
    }

    let active = true;
    let partialLine = '';
    let retryTimer: number | null = null;
    let attempt = 0;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (!active) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const q = new URLSearchParams({
        ns: podNs,
        pod: podName,
        tailLines: '120',
      });
      if (containerName) q.set('container', containerName);

      ws = new WebSocket(`${proto}://${window.location.host}/api/k8s/logs/stream?${q.toString()}`);
      ws.onopen = () => {
        if (!active) return;
        attempt = 0;
        setLogsConnected(true);
        setLiveLogs([]);
        setLogSeq((s) => s + 1);
      };
      ws.onmessage = (ev) => {
        if (!active) return;
        try {
          const msg = JSON.parse(String(ev.data)) as { type: string; data?: string; message?: string };
          if (msg.type === 'log' && msg.data) {
            const combined = partialLine + msg.data;
            const parts = combined.split(/\r?\n/);
            partialLine = parts.pop() ?? '';
            const lines = parts.map(stripAnsi).filter((l) => l.length > 0);
            if (lines.length > 0) {
              setLiveLogs((prev) => [...prev.slice(-(MAX_LOG_LINES - lines.length)), ...lines]);
              setLogSeq((s) => s + 1);
            }
          } else if (msg.type === 'error' && msg.message) {
            setLiveLogs((prev) => [...prev.slice(-(MAX_LOG_LINES - 1)), `[erro] ${stripAnsi(msg.message!)}`]);
            setLogSeq((s) => s + 1);
          }
        } catch {
          // noop
        }
      };
      ws.onclose = (ev) => {
        if (!active) return;
        if (partialLine.length > 0) {
          const tail = stripAnsi(partialLine);
          partialLine = '';
          setLiveLogs((prev) => [...prev.slice(-(MAX_LOG_LINES - 1)), tail]);
          setLogSeq((s) => s + 1);
        }
        setLogsConnected(false);
        // Não reconecta em loop infinito após fechamento limpo (1000) ou erro de política/autorização (1008)
        if (ev.code === 1000 || ev.code === 1008) return;
        attempt += 1;
        const delayMs = Math.min(15_000, 2_000 * Math.pow(2, Math.min(attempt - 1, 3)));
        retryTimer = window.setTimeout(() => {
          if (active) connect();
        }, delayMs);
      };
      ws.onerror = () => {
        if (active) setLogsConnected(false);
      };
    };

    connect();

    return () => {
      active = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      }
    };
  }, [podNs, podName, containerName, reconnectNonce]);

  const filteredLogs = useMemo(() => {
    const q = logFilter.trim().toLowerCase();
    return q ? liveLogs.filter((l) => l.toLowerCase().includes(q)) : liveLogs;
  }, [liveLogs, logFilter]);

  useEffect(() => {
    if (!autoScrollLogs) return;
    const el = scrollContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logSeq, filteredLogs.length, autoScrollLogs]);

  const downloadLogs = () => {
    const blob = new Blob([filteredLogs.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${podName || 'minecraft'}.log`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            Logs ao Vivo do Pod
            <Badge variant={logsConnected ? 'success' : 'secondary'} className="text-[10px]">
              {logsConnected ? 'Stream ativo' : 'Desconectado'}
            </Badge>
          </CardTitle>
          <CardDescription className="font-mono text-[11px]">
            {podName ?? 'Nenhum pod ativo'}
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs">
            <Switch checked={autoScrollLogs} onCheckedChange={setAutoScrollLogs} />
            <span>Auto-scroll</span>
          </label>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            title="Reconectar stream de logs"
            aria-label="Reconectar stream de logs"
            disabled={!podNs || !podName}
            onClick={() => setReconnectNonce((n) => n + 1)}
          >
            <RotateCw className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            title="Limpar logs locais"
            aria-label="Limpar logs locais"
            onClick={() => {
              setLiveLogs([]);
              setLogSeq((s) => s + 1);
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7"
            title="Baixar logs visíveis"
            aria-label="Baixar logs visíveis"
            onClick={downloadLogs}
          >
            <Download className="h-3.5 w-3.5" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={logFilter}
            onChange={(e) => setLogFilter(e.target.value)}
            placeholder="Filtrar linhas do console (ex: ERROR, WARN, joined)..."
            className="h-7 pl-8 font-mono text-xs"
          />
        </div>
        <div
          ref={scrollContainerRef}
          className="h-[360px] overflow-y-auto rounded-md border bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-200"
        >
          {filteredLogs.length === 0 ? (
            <p className="text-zinc-500">
              {liveLogs.length === 0
                ? 'Aguardando linhas de log do container...'
                : 'Nenhuma linha corresponde ao filtro.'}
            </p>
          ) : (
            filteredLogs.map((line, i) => (
              <div
                key={i}
                className={
                  /error|fatal|exception/i.test(line)
                    ? 'whitespace-pre-wrap break-all text-rose-400'
                    : /warn/i.test(line)
                      ? 'whitespace-pre-wrap break-all text-amber-300'
                      : 'whitespace-pre-wrap break-all'
                }
              >
                {line}
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}
