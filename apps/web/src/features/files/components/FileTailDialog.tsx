import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import { useSudo } from '@/app/providers/SudoProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';

interface FileTailDialogProps {
  filePath: string | null;
  rootMode: boolean;
  onClose: () => void;
}

export function FileTailDialog({ filePath, rootMode, onClose }: FileTailDialogProps) {
  const { requestSudo } = useSudo();
  const [lines, setLines] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [connected, setConnected] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reconnectKey, setReconnectKey] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!filePath) return;
    let active = true;
    let partial = '';
    setLines([]);
    setFilter('');
    setErrorMsg(null);
    setConnected(false);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({
      path: filePath,
      rootMode: rootMode ? 'true' : 'false',
      lines: '200',
    });
    const ws = new WebSocket(`${proto}//${window.location.host}/api/files/tail?${q.toString()}`);

    ws.onopen = () => {
      if (active) setConnected(true);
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
        if (msg.type === 'log' && typeof msg.data === 'string') {
          const combined = partial + msg.data;
          const parts = combined.split(/\r?\n/);
          partial = parts.pop() ?? '';
          const complete = parts.filter((l) => l.length > 0);
          if (complete.length > 0) {
            setLines((prev) => [...prev.slice(-1800), ...complete]);
          }
        } else if (msg.type === 'error') {
          setErrorMsg(msg.message ?? 'Erro no tail ao vivo.');
          if (msg.code === 'SUDO_REQUIRED') {
            void requestSudo().then((unlocked) => {
              if (active && unlocked) setReconnectKey((k) => k + 1);
            });
          }
        }
      } catch {
        // noop
      }
    };
    ws.onclose = () => {
      if (active) setConnected(false);
    };
    ws.onerror = () => {
      if (active) setErrorMsg('Falha de conexão WebSocket no tail do arquivo.');
    };

    return () => {
      active = false;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    };
  }, [filePath, rootMode, reconnectKey, requestSudo]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, autoScroll]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? lines.filter((l) => l.toLowerCase().includes(q)) : lines;
  }, [lines, filter]);

  const downloadLog = () => {
    if (!filePath) return;
    const blob = new Blob([filtered.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filePath.split('/').pop() || 'tail'}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={Boolean(filePath)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[82vh] max-w-5xl flex-col gap-3">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="font-mono text-sm">Tail ao vivo: {filePath}</DialogTitle>
            <Badge variant={connected ? 'success' : 'secondary'}>
              {connected ? 'tail -F ativo' : 'Encerrado'}
            </Badge>
          </div>
          <DialogDescription>Stream em tempo real via WebSocket (últimas 200 linhas + novas).</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filtrar linhas..."
              className="h-8 pl-8 text-xs"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs">
            <Switch checked={autoScroll} onCheckedChange={setAutoScroll} />
            <span className="font-mono text-[11px]">Auto-scroll</span>
          </label>
          <Button size="sm" variant="outline" className="h-8" onClick={() => setLines([])} aria-label="Limpar linhas">
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={downloadLog}>
            <Download className="h-3.5 w-3.5" /> Baixar
          </Button>
        </div>

        {errorMsg && (
          <p className="rounded border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 font-mono text-xs text-rose-400">
            {errorMsg}
          </p>
        )}

        <div
          ref={scrollRef}
          className="flex-1 overflow-auto rounded-lg border bg-[#09090b] p-3 font-mono text-xs leading-relaxed"
        >
          {filtered.length === 0 ? (
            <span className="text-zinc-500">Aguardando linhas...</span>
          ) : (
            filtered.map((line, i) => (
              <div
                key={i}
                className={
                  /error|fatal|exception|panic/i.test(line)
                    ? 'text-rose-400'
                    : /warn/i.test(line)
                      ? 'text-amber-300'
                      : 'text-zinc-200'
                }
              >
                {line}
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
