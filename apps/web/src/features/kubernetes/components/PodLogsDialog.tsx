import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import type { K8sPod } from '@vmcontrol/shared';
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

export interface WorkloadLogsTarget {
  kind: 'deployment' | 'statefulset' | 'daemonset';
  namespace: string;
  name: string;
}

interface PodLogsDialogProps {
  pod: K8sPod | null;
  workloadTarget?: WorkloadLogsTarget | null;
  onClose: () => void;
}

export function PodLogsDialog({ pod, workloadTarget, onClose }: PodLogsDialogProps) {
  const [selectedContainer, setSelectedContainer] = useState('');
  const [previous, setPrevious] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [connected, setConnected] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const isOpen = Boolean(pod || workloadTarget);
  const isWorkloadMode = Boolean(!pod && workloadTarget);

  const effectiveContainer = pod
    ? pod.containers.some((c) => c.name === selectedContainer)
      ? selectedContainer
      : (pod.containers[0]?.name ?? '')
    : '';

  useEffect(() => {
    if (!pod && !workloadTarget) return;
    let active = true;
    let partialLine = '';
    setLines([]);
    setFilter('');
    setErrorMsg(null);
    setConnected(false);

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({ timestamps: 'true' });

    if (pod) {
      q.set('ns', pod.namespace);
      q.set('pod', pod.name);
      q.set('tailLines', '250');
      if (effectiveContainer) q.set('container', effectiveContainer);
      if (previous) q.set('previous', 'true');
    } else if (workloadTarget) {
      q.set('mode', 'workload');
      q.set('ns', workloadTarget.namespace);
      q.set('kind', workloadTarget.kind);
      q.set('name', workloadTarget.name);
      q.set('tailLines', '100');
    }

    const ws = new WebSocket(`${proto}//${window.location.host}/api/k8s/logs/stream?${q.toString()}`);

    ws.onopen = () => {
      if (active) setConnected(true);
    };
    ws.onmessage = (e) => {
      if (!active) return;
      try {
        const msg = JSON.parse(String(e.data)) as { type?: string; data?: string; message?: string };
        if (msg.type === 'log' && typeof msg.data === 'string') {
          const combined = partialLine + msg.data;
          const parts = combined.split(/\r?\n/);
          partialLine = parts.pop() ?? '';
          const complete = parts.filter((l) => l.length > 0);
          if (complete.length > 0) {
            setLines((prev) => [...prev.slice(-1800), ...complete]);
          }
        } else if (msg.type === 'error') {
          setErrorMsg(msg.message ?? 'Erro no stream de logs.');
        }
      } catch {
        // noop
      }
    };
    ws.onclose = () => {
      if (!active) return;
      if (partialLine.length > 0) {
        const tail = partialLine;
        partialLine = '';
        setLines((prev) => [...prev.slice(-1800), tail]);
      }
      setConnected(false);
    };
    ws.onerror = () => {
      if (active) setErrorMsg('Falha de conexão WebSocket nos logs.');
    };

    return () => {
      active = false;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    };
  }, [pod, workloadTarget, effectiveContainer, previous]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, autoScroll]);

  const filteredLines = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? lines.filter((l) => l.toLowerCase().includes(q)) : lines;
  }, [lines, filter]);

  const downloadLog = () => {
    const name = pod
      ? `${pod.namespace}-${pod.name}${previous ? '-previous' : ''}`
      : workloadTarget
        ? `${workloadTarget.namespace}-${workloadTarget.kind}-${workloadTarget.name}`
        : 'k8s';
    const blob = new Blob([filteredLines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(o) => {
        if (!o) {
          setPrevious(false);
          onClose();
        }
      }}
    >
      <DialogContent className="flex h-[82vh] max-w-5xl flex-col gap-3">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle className="font-mono text-sm">
              {pod
                ? `Logs: ${pod.namespace}/${pod.name}`
                : workloadTarget
                  ? `Logs Multi-Pod: ${workloadTarget.kind}/${workloadTarget.namespace}/${workloadTarget.name}`
                  : 'Logs'}
            </DialogTitle>
            <Badge variant={connected ? 'success' : 'secondary'}>
              {previous ? 'Container anterior (--previous)' : connected ? 'Streaming ao vivo' : 'Encerrado'}
            </Badge>
          </div>
          <DialogDescription>
            {isWorkloadMode
              ? 'Agregando logs ao vivo de todas as réplicas (até 8 pods) com prefixo [pod]'
              : 'Stream nativo da API Kubernetes (@kubernetes/client-node Log)'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          {pod && pod.containers.length > 1 && (
            <select
              value={effectiveContainer}
              onChange={(e) => setSelectedContainer(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
            >
              {pod.containers.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          {pod && (
            <label
              className="flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs"
              title="Exibe logs do container anterior após CrashLoopBackOff ou reinício"
            >
              <Switch checked={previous} onCheckedChange={setPrevious} />
              <span className="font-mono text-[11px]">--previous</span>
            </label>
          )}
          <div className="relative min-w-[160px] flex-1">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Filtrar linhas de log..."
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-8 pl-8 text-xs"
            />
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs">
            <Switch checked={autoScroll} onCheckedChange={setAutoScroll} />
            <span className="font-mono text-[11px]">Auto-scroll</span>
          </label>
          <Button size="sm" variant="outline" className="h-8" onClick={() => setLines([])} aria-label="Limpar logs">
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
          {filteredLines.length === 0 ? (
            <span className="text-zinc-500">Aguardando saída de logs...</span>
          ) : (
            filteredLines.map((line, i) => (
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
