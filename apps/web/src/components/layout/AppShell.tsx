import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  ChevronDown,
  ChevronRight,
  Database,
  Lock,
  LogOut,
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
import { formatCountdown, formatUptime, formatUptimeDetailed } from '@/core/utils/format';
import {
  isSudoValid,
  useAuthSession,
  useLogoutLocalMutation,
} from '@/features/auth/hooks/use-session';
import { dockerApi } from '@/features/docker/api/docker.api';
import { useAlertsOverview } from '@/features/monitoring/hooks/use-monitoring';
import { useLatestMetrics, useSystemStatus } from '@/features/overview/hooks/use-overview';
import { CommandPalette } from './CommandPalette';
import { NAV_SECTIONS } from './navigation';

const SIDEBAR_STORAGE_KEY = 'vmcontrol-sidebar-collapsed-v1';

function readCollapsedSections(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function AppShell({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const location = useLocation();
  const { theme, toggleTheme } = useTheme();
  const { requestSudo, lockSudo } = useSudo();
  const { data: session } = useAuthSession();
  const logoutLocal = useLogoutLocalMutation();
  const { data: status } = useSystemStatus();
  const { data: metrics } = useLatestMetrics();
  const { data: alerts } = useAlertsOverview();

  const dockerOverviewQuery = useQuery({
    queryKey: queryKeys.docker.overview,
    queryFn: dockerApi.getOverview,
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [countdown, setCountdown] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(readCollapsedSections);
  const expiredHandledRef = useRef<string | null>(null);

  const isSudoActive = isSudoValid(session);
  const firingCount = alerts?.activeFiringCount ?? 0;
  const dockerAvailable = dockerOverviewQuery.data?.available;

  // Auto-expande a seção que contém a rota ativa
  useEffect(() => {
    const activeSection = NAV_SECTIONS.find((sec) =>
      sec.items.some((item) =>
        item.path === '/' ? location.pathname === '/' : location.pathname.startsWith(item.path),
      ),
    );
    if (!activeSection) return;
    setCollapsedSections((prev) => {
      if (!prev[activeSection.id]) return prev;
      return { ...prev, [activeSection.id]: false };
    });
  }, [location.pathname]);

  // Se o usuário ainda não personalizou o collapse do Docker e ele está indisponível, colapsa suavemente
  useEffect(() => {
    if (dockerAvailable === false && !location.pathname.startsWith('/docker')) {
      setCollapsedSections((prev) => {
        if ('docker' in prev) return prev;
        return { ...prev, docker: true };
      });
    }
  }, [dockerAvailable, location.pathname]);

  const toggleSection = (id: string) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // noop
      }
      return next;
    });
  };

  // Trava scroll do body e fecha drawer mobile ao pressionar Escape
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!session?.sudoActive || !session.sudoExpiresAt) {
      setCountdown('');
      expiredHandledRef.current = null;
      return;
    }
    const expiresAtIso = session.sudoExpiresAt;
    const expiresAtMs = Date.parse(expiresAtIso);
    const tick = () => {
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
        setCountdown('');
        if (expiredHandledRef.current !== expiresAtIso) {
          expiredHandledRef.current = expiresAtIso;
          qc.setQueryData<AuthSession>(queryKeys.auth.session, (prev) =>
            prev ? { ...prev, sudoActive: false, sudoExpiresAt: null } : prev,
          );
          void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
        }
        return false;
      }
      setCountdown(formatCountdown(expiresAtIso));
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
      <div className="flex h-14 items-center gap-2.5 border-b px-4 pr-11 lg:pr-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Server className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold tracking-tight">VM Control</div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">
            {status?.hostname ?? 'linux-host'} · v2
          </div>
        </div>
      </div>

      <nav aria-label="Navegação principal" className="flex-1 space-y-3 overflow-y-auto px-3 py-3.5">
        {NAV_SECTIONS.map((section) => {
          const isCollapsed = Boolean(collapsedSections[section.id]);
          const isDockerSection = section.id === 'docker';
          return (
            <div key={section.id}>
              <button
                type="button"
                onClick={() => toggleSection(section.id)}
                aria-expanded={!isCollapsed}
                className="mb-1 flex w-full items-center justify-between rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/85 transition-colors hover:bg-accent/40 hover:text-foreground cursor-pointer"
              >
                <span className="flex items-center gap-1.5 truncate">
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3 shrink-0" />
                  ) : (
                    <ChevronDown className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">{section.title}</span>
                </span>
                {isDockerSection && dockerAvailable === false && (
                  <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[9px] lowercase">
                    off
                  </Badge>
                )}
              </button>

              {!isCollapsed && (
                <div className="space-y-0.5 pl-1">
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    const showAlertsBadge = item.path === '/monitoring' && firingCount > 0;
                    return (
                      <NavLink
                        key={item.path}
                        to={item.path}
                        end={item.path === '/'}
                        onClick={() => setMobileMenuOpen(false)}
                        className={({ isActive }) =>
                          cn(
                            'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors',
                            isActive
                              ? 'bg-accent text-accent-foreground'
                              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                          )
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span className="flex-1 truncate">{item.label}</span>
                        {showAlertsBadge && (
                          <Badge variant="destructive" className="h-4 px-1.5 font-mono text-[10px]">
                            {firingCount}
                          </Badge>
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="border-t p-3">
        <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-foreground">
              {session?.email ?? 'Carregando...'}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              {session?.authMode && (
                <Badge
                  variant={
                    session.authMode === 'cloudflare'
                      ? 'success'
                      : session.authMode === 'local'
                        ? 'secondary'
                        : 'warning'
                  }
                  className="text-[10px]"
                >
                  {session.authMode === 'cloudflare'
                    ? 'CF SSO'
                    : session.authMode === 'local'
                      ? 'LOCAL'
                      : 'DEV'}
                </Badge>
              )}
              {session?.authMode === 'local' && (
                <button
                  type="button"
                  title="Sair da sessão local"
                  aria-label="Sair da sessão local"
                  disabled={logoutLocal.isPending}
                  onClick={() => logoutLocal.mutate()}
                  className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Database className="h-3 w-3" />
            <span>
              MongoDB:{' '}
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
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu de navegação">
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
              aria-label="Buscar comandos e módulos"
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
            {status && (
              <Link
                to="/host/system"
                title={formatUptimeDetailed(status.uptimeSeconds)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border bg-card px-2 py-1 font-mono text-xs tabular-nums text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent/40 hover:text-foreground sm:px-2.5"
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500 ring-2 ring-emerald-500/20" />
                <span>
                  Up <strong className="text-foreground">{formatUptime(status.uptimeSeconds)}</strong>
                </span>
              </Link>
            )}

            {metrics && (
              <Link
                to="/monitoring"
                title="Abrir gráficos detalhados de CPU, RAM e Disco"
                className="hidden items-center gap-2.5 rounded-md border bg-card px-2.5 py-1 font-mono text-xs tabular-nums transition-colors hover:border-primary/40 hover:bg-accent/40 md:flex"
              >
                <span>
                  CPU <strong className="text-foreground">{metrics.cpu.totalPercent.toFixed(1)}%</strong>
                </span>
                <Separator orientation="vertical" className="h-3.5" />
                <span>
                  RAM <strong className="text-foreground">{metrics.memory.usedPercent.toFixed(1)}%</strong>
                </span>
                {metrics.disk.totalBytes > 0 && (
                  <>
                    <Separator orientation="vertical" className="h-3.5" />
                    <span>
                      DSK <strong className="text-foreground">{metrics.disk.usedPercent.toFixed(0)}%</strong>
                    </span>
                  </>
                )}
              </Link>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="relative h-8 w-8"
              asChild
              aria-label={firingCount > 0 ? `${firingCount} alerta(s) ativo(s)` : 'Alertas e notificações'}
              title={firingCount > 0 ? `${firingCount} alerta(s) disparado(s)` : 'Alertas e notificações'}
            >
              <Link to="/monitoring?tab=alerts">
                <Bell className={cn('h-4 w-4', firingCount > 0 && 'text-rose-500')} />
                {firingCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[9px] font-bold text-white">
                    {firingCount}
                  </span>
                )}
              </Link>
            </Button>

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
                className="relative h-8 gap-1.5 text-xs"
                aria-label={
                  session === undefined || session.pinConfigured
                    ? 'Desbloquear modo elevado via PIN'
                    : 'Configurar PIN pessoal'
                }
                title={
                  session === undefined || session.pinConfigured
                    ? 'Desbloquear modo elevado via PIN'
                    : 'Você ainda não configurou seu PIN pessoal'
                }
              >
                <Shield className="h-3.5 w-3.5 text-muted-foreground" />
                {session && !session.pinConfigured && (
                  <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-500 sm:hidden" />
                )}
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

        {/* Banner de Primeiro Acesso: PIN Pessoal ainda não configurado */}
        {session && !session.pinConfigured && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-700 dark:text-amber-300 lg:px-6">
            <span className="flex items-center gap-2">
              <Shield className="h-3.5 w-3.5 shrink-0" />
              {session.pinResetRequired
                ? 'Seu PIN foi resetado pelo administrador. Crie um novo PIN pessoal para usar ações administrativas.'
                : 'Crie seu PIN pessoal (individual para o seu e-mail) para liberar ações administrativas.'}
            </span>
            <button
              type="button"
              onClick={() => void requestSudo()}
              className="shrink-0 font-semibold underline underline-offset-2 hover:opacity-80 cursor-pointer"
            >
              Criar PIN agora
            </button>
          </div>
        )}

        {/* Banner de Modo Elevado Ativo */}
        {isSudoActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-600 dark:text-amber-300 lg:px-6">
            <span className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>
                Modo elevado (PIN) ativo — ações críticas e privilegiadas liberadas por{' '}
                <strong className="font-mono tabular-nums">{countdown}</strong>.
              </span>
            </span>
            <button
              type="button"
              onClick={() => void lockSudo()}
              className="shrink-0 font-medium underline underline-offset-2 hover:opacity-80 cursor-pointer"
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
