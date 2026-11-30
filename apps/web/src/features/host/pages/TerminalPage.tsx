import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Eraser, Plus, ShieldAlert, Terminal, X } from 'lucide-react';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { snippetsApi } from '@/features/settings/api/snippets.api';
import { TerminalTabView, type TerminalTabHandle } from '../components/TerminalTabView';

interface TermTab {
  id: string;
  label: string;
  asRoot: boolean;
}

const QUICK_COMMANDS = [
  { label: 'kubectl pods', cmd: 'kubectl get pods -A -o wide\n' },
  { label: 'free -h', cmd: 'free -h\n' },
  { label: 'df -h /', cmd: 'df -h /\n' },
  { label: 'ss -tulpn', cmd: 'sudo ss -tulpn\n' },
  { label: 'k3s status', cmd: 'systemctl status k3s --no-pager | head -n 20\n' },
];

export function TerminalPage() {
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const { data: snippets = [] } = useQuery({
    queryKey: queryKeys.snippets.list,
    queryFn: snippetsApi.list,
  });

  const [tabs, setTabs] = useState<TermTab[]>([{ id: 'tab-1', label: 'ubuntu #1', asRoot: false }]);
  const [activeId, setActiveId] = useState('tab-1');
  const nextIdxRef = useRef(2);
  const refs = useRef<Record<string, TerminalTabHandle | null>>({});

  const addTab = async (asRoot: boolean) => {
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    const idx = nextIdxRef.current++;
    const id = `tab-${idx}`;
    const next: TermTab = {
      id,
      label: asRoot ? `root #${idx}` : `ubuntu #${idx}`,
      asRoot,
    };
    setTabs((prev) => [...prev, next]);
    setActiveId(id);
  };

  const closeTab = (id: string) => {
    const remaining = tabs.filter((t) => t.id !== id);
    if (remaining.length === 0) {
      const idx = nextIdxRef.current++;
      const fresh: TermTab = { id: `tab-${idx}`, label: `ubuntu #${idx}`, asRoot: false };
      setTabs([fresh]);
      setActiveId(fresh.id);
      return;
    }
    setTabs(remaining);
    if (activeId === id) {
      setActiveId(remaining[remaining.length - 1]!.id);
    }
  };

  const sendToActive = (command: string) => {
    const normalized = command.endsWith('\n') ? command : `${command}\n`;
    refs.current[activeId]?.sendInput(normalized);
  };

  const hostSnippets = snippets.filter((s) => s.category === 'host' || s.category === 'k8s');

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        className="mb-0"
        title="Terminal Host (PTY Nativo)"
        description="Shell interativo direto no Ubuntu ARM64 com suporte a múltiplas abas, resize real e elevação root via PIN."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void addTab(false)}>
              <Plus className="h-3.5 w-3.5" />
              Aba Ubuntu
            </Button>
            <Button size="sm" variant="outline" onClick={() => void addTab(true)}>
              <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
              Aba Root (PIN)
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => refs.current[activeId]?.clear()}
              title="Limpar terminal ativo"
            >
              <Eraser className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {/* Barra de Snippets Rápidos */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-muted-foreground">Atalhos:</span>
        {QUICK_COMMANDS.map((q) => (
          <Button
            key={q.label}
            size="sm"
            variant="secondary"
            className="h-7 px-2.5 font-mono text-xs"
            onClick={() => sendToActive(q.cmd)}
          >
            {q.label}
          </Button>
        ))}
        {hostSnippets.map((s) => (
          <Button
            key={s.id}
            size="sm"
            variant="outline"
            className="h-7 px-2.5 font-mono text-xs"
            onClick={() => sendToActive(s.command)}
            title={s.command}
          >
            {s.name}
          </Button>
        ))}
      </div>

      {/* Container Multi-aba */}
      <Card className="flex min-h-[540px] flex-col overflow-hidden">
        <div className="flex items-center gap-1 overflow-x-auto border-b bg-muted/40 px-2 py-1.5">
          {tabs.map((tab) => {
            const isActive = tab.id === activeId;
            return (
              <div
                key={tab.id}
                className={cn(
                  'group flex items-center gap-1 rounded-md border px-1.5 py-1 text-xs font-medium transition-colors',
                  isActive
                    ? 'border-border bg-background text-foreground shadow-xs'
                    : 'border-transparent text-muted-foreground hover:bg-background/50 hover:text-foreground',
                )}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(tab.id)}
                  className="flex items-center gap-2 px-1 text-left focus-visible:outline-none"
                >
                  <Terminal className={cn('h-3.5 w-3.5', tab.asRoot ? 'text-amber-500' : 'text-emerald-500')} />
                  <span className="font-mono">{tab.label}</span>
                  {tab.asRoot && (
                    <Badge variant="warning" className="px-1 py-0 text-[9px]">
                      root
                    </Badge>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => closeTab(tab.id)}
                  className="rounded p-0.5 opacity-60 hover:bg-muted hover:opacity-100"
                  aria-label={`Fechar aba ${tab.label}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex-1">
          {tabs.map((tab) => (
            <TerminalTabView
              key={tab.id}
              ref={(handle) => {
                refs.current[tab.id] = handle;
              }}
              asRoot={tab.asRoot}
              visible={tab.id === activeId}
            />
          ))}
        </div>
      </Card>
    </div>
  );
}
