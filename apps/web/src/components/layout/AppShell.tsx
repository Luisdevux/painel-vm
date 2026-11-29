import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Database,
  Lock,
  Menu,
  Moon,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import type { AuthSession } from '@vmcontrol/shared';
import { useSudo } from '@/app/providers/SudoProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { formatCountdown } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { useLatestMetrics, useSystemStatus } from '@/features/overview/hooks/use-overview';
import { CommandPalette } from './CommandPalette';
import { NAV_SECTIONS } from './navigation';

export function AppShell({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { theme, toggleTheme } = useTheme();
  const { requestSudo, lockSudo } = useSudo();
  const { data: session } = useAuthSession();
  const { data: status } = useSystemStatus();
  const { data: metrics } = useLatestMetrics();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [countdown, setCountdown] = useState('');

  const isSudoActive = Boolean(
    session?.sudoActive &&
      (!session.sudoExpiresAt || Date.parse(session.sudoExpiresAt) > Date.now()),
  );

  useEffect(() => {
    if (!session?.sudoActive || !session.sudoExpiresAt) {
      setCountdown('');
      return;
    }
    const expiresAtMs = Date.parse(session.sudoExpiresAt);
    const tick = () => {
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
        setCountdown('');
        qc.setQueryData<AuthSession>(queryKeys.auth.session, (prev) =>
          prev ? { ...prev, sudoActive: false, sudoExpiresAt: null } : prev,
        );
        void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
        return false;
      }
      setCountdown(formatCountdown(session.sudoExpiresAt));
      return true;
    };
    if (!tick()) return;
    const id = setInterval(() => {
      if (!tick()) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [qc, session?.sudoActive, session?.sudoExpiresAt]);

  const mongoStatus = status?.services.mongodb.status ?? 'disabled';

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2.5 border-b px-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Server className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold tracking-tight">VM Control</div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">
            {status?.hostname ?? 'oracle-arm64'} · v2
          </div>
        </div>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV_SECTIONS.map((section) => (
          <div key={section.title}>
            <div className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">
              {section.title}
            </div>
            <div className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.path}
                    to={item.path}
                    end={item.path === '/'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
                        isActive
                          ? 'bg-accent text-accent-foreground'
                          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="flex-1 truncate">{item.label}</span>
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t p-3">
        <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-foreground">
              {session?.email ?? 'Carregando...'}
            </span>
            <Badge variant={session?.authMode === 'cloudflare' ? 'success' : 'warning'} className="text-[10px]">
              {session?.authMode === 'cloudflare' ? 'CF SSO' : 'DEV'}
            </Badge>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Database className="h-3 w-3" />
            <span>
              Atlas:{' '}
              <span
                className={cn(
                  'font-mono',
                  mongoStatus === 'connected'
                    ? 'text-emerald-500'
                    : mongoStatus === 'connecting'
                      ? 'text-amber-500'
                      : 'text-rose-400',
                )}
              >
                {mongoStatus}
              </span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Sidebar Desktop */}
      <aside className="hidden w-64 shrink-0 border-r bg-card/50 lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Drawer Mobile */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 border-r bg-card shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-3.5 rounded-md p-1.5 text-muted-foreground hover:bg-accent"
              aria-label="Fechar menu"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b bg-background/85 px-4 backdrop-blur-md lg:px-6">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu"
            >
              <Menu className="h-5 w-5" />
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setCommandOpen(true)}
              className="h-8 gap-2 text-xs text-muted-foreground sm:w-64 sm:justify-between"
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Buscar comandos e módulos...</span>
              </span>
              <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] sm:inline">
                Ctrl K
              </kbd>
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {metrics && (
              <div className="hidden items-center gap-3 rounded-md border bg-card px-2.5 py-1 font-mono text-xs tabular-nums md:flex">
                <span>
                  CPU <strong className="text-foreground">{metrics.cpu.totalPercent.toFixed(1)}%</strong>
                </span>
                <Separator orientation="vertical" className="h-3.5" />
                <span>
                  RAM <strong className="text-foreground">{metrics.memory.usedPercent.toFixed(1)}%</strong>
                </span>
              </div>
            )}

            {isSudoActive ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void lockSudo()}
                className="h-8 gap-1.5 border-amber-500/40 bg-amber-500/10 text-xs text-amber-500 hover:bg-amber-500/20"
                title="Clique para bloquear o modo elevado imediatamente"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Elevado</span>
                <span className="font-mono tabular-nums">{countdown}</span>
                <Lock className="h-3 w-3 opacity-80" />
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void requestSudo()}
                className="h-8 gap-1.5 text-xs"
                title="Desbloquear modo elevado via PIN"
              >
                <Shield className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="hidden sm:inline">
                  {session === undefined || session.pinConfigured ? 'Modo Elevado' : 'Configurar PIN'}
                </span>
              </Button>
            )}

            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={toggleTheme} aria-label="Alternar tema">
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>
        </header>

        {/* Banner de Modo Elevado Ativo */}
        {isSudoActive && (
          <div className="flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-600 dark:text-amber-300 lg:px-6">
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5" />
              Modo elevado (PIN) ativo — ações críticas e privilegiadas liberadas por{' '}
              <strong className="font-mono tabular-nums">{countdown}</strong>.
            </span>
            <button
              type="button"
              onClick={() => void lockSudo()}
              className="font-medium underline underline-offset-2 hover:opacity-80 cursor-pointer"
            >
              Bloquear agora
            </button>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">{children}</main>
      </div>

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        sudoActive={isSudoActive}
        onRequestSudo={() => void requestSudo()}
        onLockSudo={() => void lockSudo()}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    </div>
  );
}
