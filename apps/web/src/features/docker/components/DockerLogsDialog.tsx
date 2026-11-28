import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Search, Trash2 } from 'lucide-react';
import type { DockerContainer } from '@vmcontrol/shared';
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

interface Props {
  container: DockerContainer | null;
  onClose: () => void;
}

export function DockerLogsDialog({ container, onClose }: Props) {
  const [lines, setLines] = useState<string[]>([]);
  const [connected, setConnected] = useState(false);
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState('');
  const pausedRef = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  pausedRef.current = paused;

  useEffect(() => {
    if (!container) return;
    setLines([]);
    setPaused(false);

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(
      `${proto}://${window.location.host}/api/docker/logs/stream?id=${encodeURIComponent(container.id)}&tail=200`,
    );

    ws.onopen = () => setConnected(true);
    ws.onmessage = (ev) => {
      if (pausedRef.current) return;
      try {
        const msg = JSON.parse(String(ev.data)) as { type: string; data?: string; message?: string };
        if (msg.type === 'log' && msg.data) {
          const split = msg.data.split(/\r?\n/).filter((l) => l.length > 0);
          setLines((prev) => [...prev.slice(-1000), ...split]);
        } else if (msg.type === 'error' && msg.message) {
          setLines((prev) => [...prev, `[erro] ${msg.message}`]);
        }
      } catch {
        // noop
      }
    };
    ws.onclose = () => setConnected(false);

    return () => ws.close();
  }, [container]);

  useEffect(() => {
    if (!paused) {
      endRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [lines, paused]);

  const visibleLines = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? lines.filter((l) => l.toLowerCase().includes(q)) : lines;
  }, [lines, filter]);

  const handleDownload = () => {
    if (!container) return;
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${container.name}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={Boolean(container)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-mono text-sm">
            Logs — {container?.name}
            <Badge variant={connected ? 'success' : 'secondary'}>
              {connected ? 'Ao vivo' : 'Desconectado'}
            </Badge>
          </DialogTitle>
          <DialogDescription className="font-mono text-xs">{container?.image}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filtrar linhas..."
              className="h-8 pl-8 font-mono text-xs"
            />
          </div>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setPaused((p) => !p)}>
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? 'Retomar' : 'Pausar'}
          </Button>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setLines([])}>
            <Trash2 className="h-3.5 w-3.5" /> Limpar
          </Button>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleDownload}>
            <Download className="h-3.5 w-3.5" /> .log
          </Button>
        </div>

        <div className="h-[440px] overflow-y-auto rounded-md border bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-200">
          {visibleLines.length === 0 ? (
            <p className="text-zinc-500">Sem logs para exibir.</p>
          ) : (
            visibleLines.map((line, i) => (
              <div key={i} className="whitespace-pre-wrap break-all">
                {line}
              </div>
            ))
          )}
          <div ref={endRef} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
