import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Check,
  Cloud,
  Database,
  Eye,
  EyeOff,
  FileKey2,
  HardDrive,
  Info,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  CommandSnippet,
  DefaultDeployRuntime,
  SnippetCategory,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { authApi } from '@/features/auth/api/auth.api';
import {
  isSudoValid,
  useAuthSession,
  useChangePinMutation,
  useLogoutLocalMutation,
  useSetupPinMutation,
} from '@/features/auth/hooks/use-session';
import {
  usePanelPreferences,
  useSystemStatus,
  useUpdatePanelPreferences,
} from '@/features/overview/hooks/use-overview';
import { snippetsApi } from '../api/snippets.api';
import { PanelConfigTransferTab } from '../components/PanelConfigTransferTab';
import { PanelDatabaseTab } from '../components/PanelDatabaseTab';
import { SettingsAppearanceTab } from '../components/SettingsAppearanceTab';
import { SettingsSidebarTab } from '../components/SettingsSidebarTab';

const COMMON_TIMEZONES = [
  'America/Sao_Paulo',
  'America/Manaus',
  'America/Fortaleza',
  'America/New_York',
  'Europe/Lisbon',
  'Europe/London',
  'UTC',
];

const SUDO_TTL_OPTIONS = [
  { value: 300, label: '5 minutos (alta segurança)' },
  { value: 900, label: '15 minutos (padrão)' },
  { value: 1800, label: '30 minutos' },
  { value: 3600, label: '60 minutos' },
];

const RETENTION_OPTIONS = [7, 14, 30, 60, 90];

const VALID_SETTINGS_TABS = new Set([
  'account',
  'users',
  'preferences',
  'appearance',
  'database',
  'config-backup',
  'sidebar',
  'snippets',
]);

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') ?? 'account';
  const activeTab = VALID_SETTINGS_TABS.has(requestedTab) ? requestedTab : 'account';
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { requestSudo, lockSudo } = useSudo();
  const { data: session } = useAuthSession();
  const { data: sysStatus } = useSystemStatus();
  const prefsQuery = usePanelPreferences();
  const updatePrefs = useUpdatePanelPreferences();
  const setupPin = useSetupPinMutation();
  const changePin = useChangePinMutation();
  const logoutLocal = useLogoutLocalMutation();

  const isOwner = Boolean(session?.isOwner);
  const sudoActive = isSudoValid(session);
  const isLocalAuth = session?.authMode === 'local';

  // --- PIN pessoal ---
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPins, setShowPins] = useState(false);

  // --- Senha local (AUTH_MODE=local) ---
  const [currentLocalPwd, setCurrentLocalPwd] = useState('');
  const [newLocalPwd, setNewLocalPwd] = useState('');
  const [confirmLocalPwd, setConfirmLocalPwd] = useState('');
  const [pwdTargetEmail, setPwdTargetEmail] = useState<string | null>(null);
  const [targetUserPwd, setTargetUserPwd] = useState('');

  const changeLocalPasswordMutation = useMutation({
    mutationFn: () =>
      authApi.changeLocalPassword({
        currentPassword: currentLocalPwd,
        newPassword: newLocalPwd,
      }),
    onSuccess: () => {
      setCurrentLocalPwd('');
      setNewLocalPwd('');
      setConfirmLocalPwd('');
      toast.success('Senha de login local atualizada com sucesso!');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alterar senha local.');
    },
  });

  const setUserLocalPasswordMutation = useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      authApi.setUserLocalPassword(email, { password }),
    onSuccess: (_res, vars) => {
      setPwdTargetEmail(null);
      setTargetUserPwd('');
      void qc.invalidateQueries({ queryKey: queryKeys.auth.allowedEmails });
      toast.success(`Senha de login local definida para ${vars.email}.`);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao definir senha local.');
    },
  });

  // --- Whitelist & Usuários ---
  const [newEmail, setNewEmail] = useState('');
  const [syncCfAccess, setSyncCfAccess] = useState(true);
  const allowedEmailsQuery = useQuery({
    queryKey: queryKeys.auth.allowedEmails,
    queryFn: authApi.listAllowedEmails,
  });
  const allowedEmailsData = allowedEmailsQuery.data;

  const addEmailMutation = useMutation({
    mutationFn: (email: string) =>
      authApi.addAllowedEmail({ email, syncCloudflareAccess: syncCfAccess }),
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.auth.allowedEmails, updated);
      setNewEmail('');
      const cfSync = updated.lastCloudflareSync;
      if (cfSync?.attempted) {
        if (cfSync.synced) {
          toast.success(`E-mail autorizado no painel e sincronizado no Cloudflare Access! ${cfSync.message}`);
        } else {
          toast.warning(`E-mail autorizado no painel, mas o Cloudflare Access não sincronizou: ${cfSync.message}`);
        }
      } else {
        toast.success('E-mail autorizado! No primeiro acesso, a pessoa criará seu próprio PIN pessoal.');
      }
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao autorizar e-mail.');
    },
  });

  const removeEmailMutation = useMutation({
    mutationFn: (email: string) => authApi.removeAllowedEmail(email),
    onSuccess: (updated, email) => {
      qc.setQueryData(queryKeys.auth.allowedEmails, updated);
      const cfSync = updated.lastCloudflareSync;
      if (cfSync?.attempted && !cfSync.synced) {
        toast.warning(`Acesso revogado no painel para ${email}. Cloudflare Access: ${cfSync.message}`);
      } else if (cfSync?.synced) {
        toast.success(`Acesso revogado no painel e removido do Cloudflare Access para ${email}.`);
      } else {
        toast.success(`Acesso revogado e PIN removido para ${email}.`);
      }
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover e-mail.');
    },
  });

  const syncCfAllMutation = useMutation({
    mutationFn: authApi.syncAllowedEmailsCloudflare,
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: queryKeys.auth.allowedEmails });
      if (res.synced) {
        toast.success(res.message);
      } else {
        toast.warning(res.message);
      }
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiClientError ? err.message : 'Erro ao sincronizar com Cloudflare Access.',
      );
    },
  });

  const resetPinMutation = useMutation({
    mutationFn: (email: string) => authApi.resetUserPin(email),
    onSuccess: (_res, email) => {
      void qc.invalidateQueries({ queryKey: queryKeys.auth.allowedEmails });
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
      toast.success(`PIN de ${email} resetado! No próximo acesso será solicitado um novo PIN.`);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao resetar PIN do usuário.');
    },
  });

  // --- Preferências do Painel ---
  const [prefsDirty, setPrefsDirty] = useState(false);
  const [sudoTtlSeconds, setSudoTtlSeconds] = useState(900);
  const [metricsRetentionDays, setMetricsRetentionDays] = useState(30);
  const [displayTimezone, setDisplayTimezone] = useState('America/Sao_Paulo');
  const [defaultDeployRuntime, setDefaultDeployRuntime] = useState<DefaultDeployRuntime>('auto');
  const [showBeginnerTips, setShowBeginnerTips] = useState(true);

  useEffect(() => {
    if (!prefsQuery.data || prefsDirty) return;
    setSudoTtlSeconds(prefsQuery.data.sudoTtlSeconds);
    setMetricsRetentionDays(prefsQuery.data.metricsRetentionDays);
    setDisplayTimezone(prefsQuery.data.displayTimezone);
    setDefaultDeployRuntime(prefsQuery.data.defaultDeployRuntime);
    setShowBeginnerTips(prefsQuery.data.showBeginnerTips);
  }, [prefsQuery.data, prefsDirty]);

  const handleSavePrefs = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await updatePrefs.mutateAsync({
        sudoTtlSeconds,
        metricsRetentionDays,
        displayTimezone: displayTimezone.trim() || 'America/Sao_Paulo',
        defaultDeployRuntime,
        showBeginnerTips,
      });
      setPrefsDirty(false);
      toast.success('Preferências globais salvas com sucesso!');
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar preferências.');
    }
  };

  // --- Snippets ---
  const [snipName, setSnipName] = useState('');
  const [snipCategory, setSnipCategory] = useState<SnippetCategory>('host');
  const [snipCmd, setSnipCmd] = useState('');
  const [snipDesc, setSnipDesc] = useState('');
  const [snipRequiresSudo, setSnipRequiresSudo] = useState(false);
  const [editingSnippetId, setEditingSnippetId] = useState<string | null>(null);
  const [snipSearch, setSnipSearch] = useState('');
  const [snipCatFilter, setSnipCatFilter] = useState<SnippetCategory | 'all'>('all');

  const snippetsQuery = useQuery({
    queryKey: queryKeys.snippets.list,
    queryFn: snippetsApi.list,
  });
  const snippets = snippetsQuery.data ?? [];

  const filteredSnippets = useMemo(() => {
    const q = snipSearch.trim().toLowerCase();
    return snippets.filter((s) => {
      if (snipCatFilter !== 'all' && s.category !== snipCatFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        (s.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [snippets, snipSearch, snipCatFilter]);

  const snippetsPagination = usePagination(filteredSnippets, {
    defaultPageSize: 8,
    resetKey: `${snipSearch}|${snipCatFilter}`,
  });

  const resetSnippetForm = () => {
    setSnipName('');
    setSnipCategory('host');
    setSnipCmd('');
    setSnipDesc('');
    setSnipRequiresSudo(false);
    setEditingSnippetId(null);
  };

  const createSnippet = useMutation({
    mutationFn: snippetsApi.create,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.snippets.list });
      resetSnippetForm();
      toast.success('Snippet salvo no MongoDB Atlas.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar snippet.');
    },
  });

  const updateSnippet = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof snippetsApi.update>[1] }) =>
      snippetsApi.update(id, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.snippets.list });
      resetSnippetForm();
      toast.success('Snippet atualizado com sucesso.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar snippet.');
    },
  });

  const deleteSnippet = useMutation({
    mutationFn: snippetsApi.remove,
    onSuccess: (_res, id) => {
      if (editingSnippetId === id) resetSnippetForm();
      void qc.invalidateQueries({ queryKey: queryKeys.snippets.list });
      toast.success('Snippet removido.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover snippet.');
    },
  });

  const startEditSnippet = (snippet: CommandSnippet) => {
    setEditingSnippetId(snippet.id);
    setSnipName(snippet.name);
    setSnipCategory(snippet.category);
    setSnipCmd(snippet.command);
    setSnipDesc(snippet.description ?? '');
    setSnipRequiresSudo(snippet.requiresSudo);
  };

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (newPin.length < 6) {
      toast.error('O PIN precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (/\s/.test(newPin)) {
      toast.error('O PIN não pode conter espaços.');
      return;
    }
    if (newPin !== confirmPin) {
      toast.error('A confirmação do PIN não confere.');
      return;
    }
    try {
      if (session?.pinConfigured) {
        await changePin.mutateAsync({ currentPin, newPin });
        toast.success('Seu PIN pessoal foi alterado! Sessão elevada reiniciada por segurança.');
      } else {
        await setupPin.mutateAsync({ pin: newPin });
        toast.success('PIN pessoal configurado com sucesso!');
      }
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao atualizar PIN.');
    }
  };

  const handleSnippetSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!snipName.trim() || !snipCmd.trim()) return;
    const payload = {
      name: snipName.trim(),
      category: snipCategory,
      command: snipCmd.trim(),
      description: snipDesc.trim() || undefined,
      requiresSudo: snipRequiresSudo,
    };
    if (editingSnippetId) {
      updateSnippet.mutate({ id: editingSnippetId, body: payload });
    } else {
      createSnippet.mutate(payload);
    }
  };

  const mongoStatus = sysStatus?.services.mongodb.status ?? 'disabled';

  return (
    <div>
      <PageHeader
        title="Configurações & Segurança"
        description="Gerencie seu PIN pessoal, usuários autorizados (Zero Trust), preferências globais e snippets."
      />

      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          const next = new URLSearchParams(searchParams);
          if (value === 'account') next.delete('tab');
          else next.set('tab', value);
          setSearchParams(next, { replace: true });
        }}
        className="space-y-4"
      >
        <TabsList>
          <TabsTrigger value="account" className="gap-1.5">
            <KeyRound className="h-3.5 w-3.5" /> Minha Conta & PIN
          </TabsTrigger>
          <TabsTrigger value="users" className="gap-1.5">
            <Users className="h-3.5 w-3.5" /> Usuários & Acessos
            {allowedEmailsData && (
              <Badge variant="secondary" className="ml-1 h-4 px-1.5 font-mono text-[10px]">
                {allowedEmailsData.emails.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="preferences" className="gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5" /> Preferências
          </TabsTrigger>
          <TabsTrigger value="appearance" className="gap-1.5">
            <Palette className="h-3.5 w-3.5" /> Aparência & Temas
          </TabsTrigger>
          <TabsTrigger value="database" className="gap-1.5">
            <Database className="h-3.5 w-3.5" /> Banco do Painel
          </TabsTrigger>
          <TabsTrigger value="config-backup" className="gap-1.5">
            <FileKey2 className="h-3.5 w-3.5" /> Backup de Config
          </TabsTrigger>
          <TabsTrigger value="sidebar" className="gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5" /> Menu Lateral
          </TabsTrigger>
          <TabsTrigger value="snippets" className="gap-1.5">
            <Terminal className="h-3.5 w-3.5" /> Snippets & Integrações
          </TabsTrigger>
        </TabsList>

        {/* ABA 1: MINHA CONTA & PIN PESSOAL */}
        <TabsContent value="account">
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-primary" />
                  Sessão Atual
                </CardTitle>
                <CardDescription>
                  Cada e-mail autorizado usa seu próprio PIN individual, mantendo auditoria isolada.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {session === undefined ? (
                  <Skeleton className="h-36 w-full" />
                ) : (
                  <>
                    <div className="space-y-2.5 rounded-lg border bg-muted/30 p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-muted-foreground">E-mail autenticado</span>
                        <span className="font-mono font-medium text-foreground break-all">{session.email}</span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-muted-foreground">Papel no painel</span>
                        <Badge variant={session.isOwner ? 'default' : 'secondary'}>
                          {session.isOwner ? 'Owner (Administrador Principal)' : 'Operador'}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-muted-foreground">Autenticação</span>
                        <Badge
                          variant={
                            session.authMode === 'cloudflare'
                              ? 'success'
                              : session.authMode === 'local'
                                ? 'secondary'
                                : 'warning'
                          }
                        >
                          {session.authMode === 'cloudflare'
                            ? 'Cloudflare Zero Trust SSO'
                            : session.authMode === 'local'
                              ? 'Autenticação Local (Cookie)'
                              : 'Modo Desenvolvimento'}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-muted-foreground">PIN pessoal</span>
                        {session.pinConfigured ? (
                          <Badge variant="success">Configurado</Badge>
                        ) : session.pinResetRequired ? (
                          <Badge variant="warning">Resetado — defina um novo PIN</Badge>
                        ) : (
                          <Badge variant="warning">Pendente (1º acesso)</Badge>
                        )}
                      </div>
                      {session.pinUpdatedAt && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-muted-foreground">Última atualização do PIN</span>
                          <span className="font-mono text-foreground">{formatDateTime(session.pinUpdatedAt)}</span>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-muted-foreground">Duração do Modo Elevado</span>
                        <span className="font-mono text-foreground">
                          {Math.round((session.sudoTtlSeconds ?? 900) / 60)} min
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {sudoActive ? (
                        <Button variant="outline" size="sm" onClick={() => void lockSudo()}>
                          <Lock className="h-3.5 w-3.5" /> Bloquear Modo Elevado agora
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => void requestSudo()}>
                          <Shield className="h-3.5 w-3.5" />{' '}
                          {session.pinConfigured ? 'Desbloquear Modo Elevado' : 'Criar e Ativar PIN'}
                        </Button>
                      )}
                      {isLocalAuth && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={logoutLocal.isPending}
                          onClick={() => logoutLocal.mutate()}
                        >
                          <LogOut className="h-3.5 w-3.5" /> Sair da sessão
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-primary" />
                  {session === undefined
                    ? 'Meu PIN Pessoal'
                    : session.pinConfigured
                      ? 'Alterar Meu PIN Pessoal'
                      : 'Criar Meu PIN Pessoal'}
                </CardTitle>
                <CardDescription>
                  Armazenado com hash criptográfico scrypt no MongoDB + cache local 0600. Alterar o PIN revoga imediatamente sua sessão elevada atual.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {session === undefined ? (
                  <Skeleton className="h-44 w-full" />
                ) : (
                  <form onSubmit={(e) => void handlePinSubmit(e)} className="space-y-3">
                    {session.pinConfigured && (
                      <div className="space-y-1">
                        <label htmlFor="settings-current-pin" className="text-xs font-medium text-muted-foreground">
                          PIN atual
                        </label>
                        <div className="relative">
                          <Input
                            id="settings-current-pin"
                            type={showPins ? 'text' : 'password'}
                            autoComplete="current-password"
                            value={currentPin}
                            onChange={(e) => setCurrentPin(e.target.value)}
                            placeholder="••••••"
                            className="pr-10 font-mono"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setShowPins((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                            aria-label={showPins ? 'Ocultar PINs' : 'Mostrar PINs'}
                          >
                            {showPins ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="space-y-1">
                      <label htmlFor="settings-new-pin" className="text-xs font-medium text-muted-foreground">
                        Novo PIN pessoal (mín. 6 caracteres, sem espaços)
                      </label>
                      <div className="relative">
                        <Input
                          id="settings-new-pin"
                          type={showPins ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={newPin}
                          onChange={(e) => setNewPin(e.target.value)}
                          placeholder="••••••"
                          className="pr-10 font-mono"
                        />
                        {!session.pinConfigured && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setShowPins((v) => !v)}
                            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                            aria-label={showPins ? 'Ocultar PINs' : 'Mostrar PINs'}
                          >
                            {showPins ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="settings-confirm-pin" className="text-xs font-medium text-muted-foreground">
                        Confirmar novo PIN
                      </label>
                      <Input
                        id="settings-confirm-pin"
                        type={showPins ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPin}
                        onChange={(e) => setConfirmPin(e.target.value)}
                        placeholder="••••••"
                        className="font-mono"
                      />
                    </div>
                    <Button type="submit" disabled={setupPin.isPending || changePin.isPending}>
                      <Save className="h-4 w-4" />
                      {session.pinConfigured ? 'Atualizar Meu PIN' : 'Salvar Meu PIN'}
                    </Button>
                  </form>
                )}
              </CardContent>
            </Card>
          </div>

          {isLocalAuth && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Lock className="h-4 w-4 text-primary" />
                  Alterar Minha Senha de Login Local
                </CardTitle>
                <CardDescription className="text-xs">
                  Trocar sua senha revoga sessões antigas em outros navegadores e mantém esta sessão ativa.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newLocalPwd.length < 8) {
                      toast.error('A nova senha deve ter no mínimo 8 caracteres.');
                      return;
                    }
                    if (newLocalPwd !== confirmLocalPwd) {
                      toast.error('A confirmação da nova senha não confere.');
                      return;
                    }
                    changeLocalPasswordMutation.mutate();
                  }}
                  className="grid gap-3 sm:grid-cols-3"
                >
                  <div className="space-y-1">
                    <label htmlFor="local-cur-pwd" className="text-xs font-medium text-muted-foreground">
                      Senha atual
                    </label>
                    <Input
                      id="local-cur-pwd"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={currentLocalPwd}
                      onChange={(e) => setCurrentLocalPwd(e.target.value)}
                      placeholder="••••••••"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="local-new-pwd" className="text-xs font-medium text-muted-foreground">
                      Nova senha (mín. 8 caracteres)
                    </label>
                    <Input
                      id="local-new-pwd"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={newLocalPwd}
                      onChange={(e) => setNewLocalPwd(e.target.value)}
                      placeholder="••••••••"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="local-confirm-pwd" className="text-xs font-medium text-muted-foreground">
                      Confirmar nova senha
                    </label>
                    <Input
                      id="local-confirm-pwd"
                      type="password"
                      autoComplete="new-password"
                      required
                      value={confirmLocalPwd}
                      onChange={(e) => setConfirmLocalPwd(e.target.value)}
                      placeholder="••••••••"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <Button type="submit" size="sm" disabled={changeLocalPasswordMutation.isPending}>
                      <Save className="h-3.5 w-3.5" />
                      {changeLocalPasswordMutation.isPending ? 'Atualizando...' : 'Atualizar Senha Local'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ABA 2: USUÁRIOS & ACESSOS (OWNER) */}
        <TabsContent value="users">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Usuários Autorizados & PINs Individuais
              </CardTitle>
              <CardDescription>
                Libere ou revogue e-mails em tempo real sem reiniciar o servidor. Cada pessoa cria seu próprio PIN pessoal no primeiro acesso — você nunca precisa compartilhar o seu.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {isLocalAuth ? (
                      <>
                        Modo <strong>Autenticação Local</strong> ativo: após autorizar um novo e-mail abaixo, use{' '}
                        <strong>Definir Senha</strong> para criar a senha inicial de login dessa pessoa. Cada usuário cria seu próprio PIN de ações críticas no primeiro acesso.
                      </>
                    ) : allowedEmailsData?.cloudflareSync?.panelAppFound ? (
                      <>
                        <strong>Sincronização automática com Cloudflare Access ativa</strong> (
                        <span className="font-mono">
                          {allowedEmailsData.cloudflareSync.appName}
                          {allowedEmailsData.cloudflareSync.policyName
                            ? ` → ${allowedEmailsData.cloudflareSync.policyName}`
                            : ''}
                        </span>
                        ): liberar ou revogar e-mails aqui atualiza automaticamente a política de OTP na Cloudflare (preservando outras regras).
                        {allowedEmailsData.cloudflareSync.scope === 'zone' &&
                          allowedEmailsData.cloudflareSync.reusablePolicy && (
                            <>
                              {' '}
                              <span className="text-amber-700 dark:text-amber-300">
                                (Política reutilizável detectada via escopo de Zona: para alterá-la pelo painel, confirme que seu token também possui{' '}
                                <strong>Account → Access: Apps and Policies → Edit</strong>.)
                              </span>
                            </>
                          )}
                      </>
                    ) : (
                      <>
                        Configure a API da Cloudflare em{' '}
                        <Link to="/domains" className="font-semibold underline">
                          Domínios &amp; Cloudflare
                        </Link>{' '}
                        com permissão <strong>Access: Apps and Policies (Write)</strong> para liberar/revogar e-mails de OTP automaticamente na Cloudflare também.
                      </>
                    )}
                  </span>
                </div>
                {!isLocalAuth && isOwner && allowedEmailsData?.cloudflareSync?.panelAppFound && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 text-xs"
                    disabled={syncCfAllMutation.isPending}
                    onClick={() => syncCfAllMutation.mutate()}
                  >
                    <Cloud className="h-3.5 w-3.5" />
                    {syncCfAllMutation.isPending ? 'Sincronizando...' : 'Sincronizar Todos (PIN)'}
                  </Button>
                )}
              </div>

              {isOwner ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newEmail.trim()) addEmailMutation.mutate(newEmail.trim());
                  }}
                  className="space-y-2"
                >
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      type="email"
                      placeholder="novo.operador@exemplo.com"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      className="font-mono text-xs"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      className="shrink-0"
                      disabled={!newEmail.trim() || addEmailMutation.isPending}
                    >
                      <Plus className="h-4 w-4" /> Liberar E-mail (PIN)
                    </Button>
                  </div>
                  {!isLocalAuth && allowedEmailsData?.cloudflareSync?.panelAppFound && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                      <Switch checked={syncCfAccess} onCheckedChange={setSyncCfAccess} />
                      <span>Liberar automaticamente na política do Cloudflare Access (para receber código OTP)</span>
                    </label>
                  )}
                </form>
              ) : (
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  Somente o administrador principal (<strong>Owner</strong>) pode adicionar/revogar usuários ou resetar PINs.
                </div>
              )}

              {allowedEmailsQuery.isError ? (
                <QueryErrorCard
                  error={allowedEmailsQuery.error}
                  title="Erro ao carregar whitelist de e-mails"
                  onRetry={() => void allowedEmailsQuery.refetch()}
                  isRetrying={allowedEmailsQuery.isFetching}
                />
              ) : allowedEmailsQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : (
                <div className="divide-y rounded-lg border">
                  {!allowedEmailsData?.emails.length ? (
                    <p className="px-4 py-4 text-center text-xs text-muted-foreground">
                      {isLocalAuth
                        ? 'Nenhum usuário adicional cadastrado. Adicione e-mails acima e defina uma senha local.'
                        : 'Nenhuma restrição adicional de e-mail configurada (qualquer usuário aprovado pelo Cloudflare Access pode entrar).'}
                    </p>
                  ) : (
                    allowedEmailsData.emails.map((item) => {
                      const isSelf = session?.email.toLowerCase() === item.email.toLowerCase();
                      const isLocked = Boolean(item.pinLockedUntil);
                      return (
                        <div
                          key={item.email}
                          className="flex flex-col gap-2.5 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
                              {item.isOwner ? (
                                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                              ) : (
                                <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              )}
                              <span className="truncate font-semibold text-foreground">{item.email}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={item.isOwner ? 'secondary' : 'outline'} className="text-[10px]">
                                {item.source === 'env'
                                  ? 'Owner (.env)'
                                  : item.isOwner
                                    ? 'Owner'
                                    : 'Operador'}
                              </Badge>
                              {isSelf && (
                                <Badge variant="success" className="text-[10px]">
                                  Você
                                </Badge>
                              )}
                              {isLocked ? (
                                <Badge variant="destructive" className="text-[10px]">
                                  PIN Bloqueado (tentativas)
                                </Badge>
                              ) : item.pinConfigured ? (
                                <Badge variant="success" className="text-[10px]">
                                  PIN ativo
                                </Badge>
                              ) : item.pinResetRequired ? (
                                <Badge variant="warning" className="text-[10px]">
                                  Reset solicitado
                                </Badge>
                              ) : (
                                <Badge variant="warning" className="text-[10px]">
                                  Aguardando 1º PIN
                                </Badge>
                              )}
                              {item.pinUpdatedAt && (
                                <span className="text-[11px] text-muted-foreground">
                                  Atualizado em {formatDateTime(item.pinUpdatedAt)}
                                </span>
                              )}
                              {isLocalAuth && (
                                <Badge variant={item.hasLocalPassword ? 'secondary' : 'warning'} className="text-[10px]">
                                  {item.hasLocalPassword ? 'Senha local ativa' : 'Sem senha local'}
                                </Badge>
                              )}
                            </div>
                            {isLocalAuth && isOwner && pwdTargetEmail === item.email && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (targetUserPwd.length < 8) {
                                    toast.error('A senha deve ter no mínimo 8 caracteres.');
                                    return;
                                  }
                                  setUserLocalPasswordMutation.mutate({
                                    email: item.email,
                                    password: targetUserPwd,
                                  });
                                }}
                                className="mt-2 flex flex-wrap items-center gap-2"
                              >
                                <Input
                                  type="password"
                                  value={targetUserPwd}
                                  onChange={(e) => setTargetUserPwd(e.target.value)}
                                  placeholder="Nova senha (mín. 8 chars)"
                                  className="h-7 w-52 text-xs"
                                />
                                <Button
                                  type="submit"
                                  size="sm"
                                  className="h-7 text-xs"
                                  disabled={setUserLocalPasswordMutation.isPending}
                                >
                                  Salvar Senha (PIN)
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-xs"
                                  onClick={() => {
                                    setPwdTargetEmail(null);
                                    setTargetUserPwd('');
                                  }}
                                >
                                  Cancelar
                                </Button>
                              </form>
                            )}
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            {isLocalAuth && isOwner && !isSelf && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => {
                                  setPwdTargetEmail(pwdTargetEmail === item.email ? null : item.email);
                                  setTargetUserPwd('');
                                }}
                              >
                                <KeyRound className="h-3 w-3" />{' '}
                                {item.hasLocalPassword ? 'Trocar Senha' : 'Definir Senha'}
                              </Button>
                            )}
                            {isOwner && !isSelf && (item.pinConfigured || isLocked) && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                disabled={resetPinMutation.isPending}
                                onClick={async () => {
                                  if (
                                    await confirm(
                                      `Resetar o PIN pessoal de ${item.email}? A sessão elevada atual desse usuário será revogada e ele precisará criar um novo PIN no próximo acesso.`,
                                    )
                                  ) {
                                    resetPinMutation.mutate(item.email);
                                  }
                                }}
                              >
                                <RotateCcw className="h-3 w-3" /> Resetar PIN
                              </Button>
                            )}

                            {isOwner && item.removable && !isSelf ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs text-muted-foreground hover:text-destructive"
                                disabled={removeEmailMutation.isPending}
                                aria-label={`Revogar acesso de ${item.email}`}
                                onClick={async () => {
                                  if (
                                    await confirm(
                                      `Revogar o acesso do e-mail ${item.email} e apagar o PIN pessoal associado?`,
                                    )
                                  ) {
                                    removeEmailMutation.mutate(item.email);
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Revogar
                              </Button>
                            ) : (
                              <span className="px-1 text-[11px] text-muted-foreground">
                                {item.isOwner || isSelf ? 'Protegido' : 'Somente leitura'}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ABA 3: PREFERÊNCIAS GLOBAIS DO PAINEL */}
        <TabsContent value="preferences">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-primary" />
                Preferências Globais do Painel
              </CardTitle>
              <CardDescription>
                Personalize o tempo de validade do Modo Elevado (PIN), fuso horário, motor padrão de deploy e dicas didáticas para iniciantes.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {prefsQuery.isError ? (
                <QueryErrorCard
                  error={prefsQuery.error}
                  title="Erro ao carregar preferências"
                  onRetry={() => void prefsQuery.refetch()}
                  isRetrying={prefsQuery.isFetching}
                />
              ) : prefsQuery.isLoading ? (
                <Skeleton className="h-56 w-full" />
              ) : (
                <form onSubmit={(e) => void handleSavePrefs(e)} className="space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label htmlFor="pref-sudo-ttl" className="text-xs font-medium text-foreground">
                        Duração do Modo Elevado (PIN)
                      </label>
                      <select
                        id="pref-sudo-ttl"
                        disabled={!isOwner}
                        value={sudoTtlSeconds}
                        onChange={(e) => {
                          setPrefsDirty(true);
                          setSudoTtlSeconds(Number(e.target.value));
                        }}
                        className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                      >
                        {SUDO_TTL_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-muted-foreground">
                        Tempo até o PIN expirar automaticamente após desbloquear ações críticas.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="pref-retention" className="text-xs font-medium text-foreground">
                        Retenção de Métricas Históricas
                      </label>
                      <select
                        id="pref-retention"
                        disabled={!isOwner}
                        value={metricsRetentionDays}
                        onChange={(e) => {
                          setPrefsDirty(true);
                          setMetricsRetentionDays(Number(e.target.value));
                        }}
                        className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                      >
                        {RETENTION_OPTIONS.map((days) => (
                          <option key={days} value={days}>
                            {days} dias no MongoDB
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-muted-foreground">
                        Janela de retenção para histórico de CPU, RAM, Disco e gráficos.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="pref-tz" className="text-xs font-medium text-foreground">
                        Fuso Horário de Exibição
                      </label>
                      <select
                        id="pref-tz"
                        disabled={!isOwner}
                        value={displayTimezone || 'America/Sao_Paulo'}
                        onChange={(e) => {
                          setPrefsDirty(true);
                          setDisplayTimezone(e.target.value);
                        }}
                        className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                      >
                        {!COMMON_TIMEZONES.includes(displayTimezone) && displayTimezone && (
                          <option value={displayTimezone}>{displayTimezone} (personalizado)</option>
                        )}
                        {COMMON_TIMEZONES.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                      <p className="text-[11px] text-muted-foreground">
                        Usado para traduzir agendamentos UTC (como backups automáticos) para o seu horário local.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="pref-runtime" className="text-xs font-medium text-foreground">
                        Motor Padrão na App Store & Deploy
                      </label>
                      <select
                        id="pref-runtime"
                        disabled={!isOwner}
                        value={defaultDeployRuntime}
                        onChange={(e) => {
                          setPrefsDirty(true);
                          setDefaultDeployRuntime(e.target.value as DefaultDeployRuntime);
                        }}
                        className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                      >
                        <option value="auto">Automático (detectar K3s / Docker)</option>
                        <option value="k3s">Kubernetes (K3s)</option>
                        <option value="docker">Docker Compose</option>
                      </select>
                      <p className="text-[11px] text-muted-foreground">
                        Escolhe qual runtime vem pré-selecionado ao subir novos aplicativos pelo assistente.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-lg border bg-muted/30 p-3.5">
                    <div className="space-y-0.5">
                      <label htmlFor="pref-tips" className="text-xs font-semibold text-foreground">
                        Exibir dicas explicativas para iniciantes (ícones de ajuda ?)
                      </label>
                      <p className="text-[11px] text-muted-foreground">
                        Mostra explicações rápidas em português simples sobre termos como Pod, Ingress, PVC, Cron, Fail2Ban e Chmod.
                      </p>
                    </div>
                    <Switch
                      id="pref-tips"
                      disabled={!isOwner}
                      checked={showBeginnerTips}
                      onCheckedChange={(v) => {
                        setPrefsDirty(true);
                        setShowBeginnerTips(v);
                      }}
                    />
                  </div>

                  {isOwner ? (
                    <Button type="submit" disabled={updatePrefs.isPending}>
                      <Save className="h-4 w-4" />
                      {updatePrefs.isPending ? 'Salvando...' : 'Salvar Preferências (PIN)'}
                    </Button>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Somente o Owner pode alterar as preferências globais do painel.
                    </p>
                  )}
                </form>
              )}
            </CardContent>
          </Card>

          {/* Card de Ambiente & Capabilities Auto-Detectadas na VM */}
          {sysStatus && (
            <Card className="mt-6">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Server className="h-4 w-4 text-primary" />
                  Ambiente & Recursos Auto-Detectados na VM
                </CardTitle>
                <CardDescription className="text-xs">
                  O painel detecta automaticamente o host, caminhos e runtimes disponíveis neste servidor.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 text-xs">
                <div className="grid gap-2.5 rounded-lg border bg-muted/20 p-3.5 sm:grid-cols-2">
                  <div>
                    <span className="text-muted-foreground">Host / Arquitetura:</span>{' '}
                    <span className="font-mono font-medium">
                      {sysStatus.hostname} ({sysStatus.platform}/{sysStatus.arch})
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Modo de Autenticação:</span>{' '}
                    <Badge variant="outline" className="ml-1 font-mono text-[10px]">
                      {sysStatus.authMode}
                    </Badge>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Serviço Systemd:</span>{' '}
                    <span className="font-mono font-medium">{sysStatus.panelServiceName}</span>
                  </div>
                  <div className="min-w-0 truncate">
                    <span className="text-muted-foreground">Diretório de Apps:</span>{' '}
                    <span className="font-mono font-medium">{sysStatus.aplicacoesRoot || '—'}</span>
                  </div>
                </div>

                {sysStatus.capabilities && (
                  <div className="flex flex-wrap gap-2">
                    {[
                      { key: 'systemd', label: 'Systemd', ok: sysStatus.capabilities.systemd },
                      { key: 'apt', label: 'APT (Debian/Ubuntu)', ok: sysStatus.capabilities.apt },
                      { key: 'ufw', label: 'UFW Firewall', ok: sysStatus.capabilities.ufw },
                      { key: 'k8s', label: 'Kubernetes / K3s', ok: sysStatus.capabilities.k8s },
                      { key: 'docker', label: 'Docker Engine', ok: sysStatus.capabilities.docker },
                      { key: 'cloudflared', label: 'Cloudflared Daemon', ok: sysStatus.capabilities.cloudflared },
                    ].map((cap) => (
                      <Badge
                        key={cap.key}
                        variant={cap.ok ? 'success' : 'secondary'}
                        className="font-mono text-[10px]"
                      >
                        {cap.ok ? '✓' : '—'} {cap.label}
                      </Badge>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* ABA 4: SNIPPETS & INTEGRAÇÕES */}
        <TabsContent value="snippets">
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2">
                  <span>Snippets de Comandos (MongoDB)</span>
                  {editingSnippetId && (
                    <Badge variant="warning" className="text-[10px]">
                      Editando snippet
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription>
                  Atalhos reutilizáveis para Terminal Host, Kubernetes, Docker e Console RCON.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={handleSnippetSubmit} className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      placeholder="Nome do snippet (ex: Status K3s)"
                      value={snipName}
                      onChange={(e) => setSnipName(e.target.value)}
                    />
                    <select
                      aria-label="Categoria do snippet"
                      value={snipCategory}
                      onChange={(e) => setSnipCategory(e.target.value as SnippetCategory)}
                      className="h-9 rounded-md border border-input bg-background px-2.5 text-xs sm:w-32"
                    >
                      <option value="host">Host</option>
                      <option value="k8s">K8s</option>
                      <option value="docker">Docker</option>
                      <option value="rcon">RCON</option>
                    </select>
                  </div>
                  <Input
                    placeholder="Comando (ex: systemctl status k3s --no-pager)"
                    value={snipCmd}
                    onChange={(e) => setSnipCmd(e.target.value)}
                    className="font-mono text-xs"
                  />
                  <Input
                    placeholder="Descrição opcional (ex: Verifica status do serviço K3s sem paginação)"
                    value={snipDesc}
                    onChange={(e) => setSnipDesc(e.target.value)}
                    className="text-xs"
                  />
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                      <Switch checked={snipRequiresSudo} onCheckedChange={setSnipRequiresSudo} />
                      <span>Indicar que exige sudo / root</span>
                    </label>
                    <div className="flex items-center gap-2">
                      {editingSnippetId && (
                        <Button type="button" variant="outline" size="sm" onClick={resetSnippetForm}>
                          <X className="h-3.5 w-3.5" /> Cancelar
                        </Button>
                      )}
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          !snipName.trim() ||
                          !snipCmd.trim() ||
                          createSnippet.isPending ||
                          updateSnippet.isPending
                        }
                      >
                        {editingSnippetId ? (
                          <>
                            <Check className="h-4 w-4" /> Atualizar
                          </>
                        ) : (
                          <>
                            <Plus className="h-4 w-4" /> Salvar
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                </form>

                {/* Filtros de busca */}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Filtrar snippets por nome ou comando..."
                      value={snipSearch}
                      onChange={(e) => setSnipSearch(e.target.value)}
                      className="h-8 pl-8 text-xs"
                    />
                  </div>
                  <select
                    aria-label="Filtrar por categoria"
                    value={snipCatFilter}
                    onChange={(e) => setSnipCatFilter(e.target.value as SnippetCategory | 'all')}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="all">Todas categorias</option>
                    <option value="host">Host</option>
                    <option value="k8s">K8s</option>
                    <option value="docker">Docker</option>
                    <option value="rcon">RCON</option>
                  </select>
                </div>

                <div className="space-y-2">
                  {snippetsQuery.isError ? (
                    <QueryErrorCard
                      error={snippetsQuery.error}
                      title="Erro ao carregar snippets"
                      onRetry={() => void snippetsQuery.refetch()}
                      isRetrying={snippetsQuery.isFetching}
                    />
                  ) : snippetsQuery.isLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : snippetsPagination.pageItems.length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      {snippets.length === 0
                        ? 'Nenhum snippet salvo ainda.'
                        : 'Nenhum snippet encontrado para o filtro atual.'}
                    </p>
                  ) : (
                    <>
                      {snippetsPagination.pageItems.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-sm font-medium">{s.name}</span>
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {s.category}
                              </Badge>
                              {s.requiresSudo && (
                                <Badge variant="warning" className="font-mono text-[10px]">
                                  sudo
                                </Badge>
                              )}
                            </div>
                            <code className="block truncate font-mono text-xs text-muted-foreground">
                              {s.command}
                            </code>
                            {s.description && (
                              <p className="truncate text-[11px] text-muted-foreground/80">{s.description}</p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Editar snippet ${s.name}`}
                              title="Editar snippet"
                              className="h-7 w-7 text-muted-foreground hover:text-foreground"
                              onClick={() => startEditSnippet(s)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Remover snippet ${s.name}`}
                              title="Remover snippet"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              disabled={deleteSnippet.isPending}
                              onClick={async () => {
                                if (await confirm(`Remover snippet "${s.name}"?`)) {
                                  deleteSnippet.mutate(s.id);
                                }
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      ))}
                      <DataTablePagination
                        page={snippetsPagination.page}
                        pageSize={snippetsPagination.pageSize}
                        total={snippetsPagination.total}
                        onPageChange={snippetsPagination.setPage}
                        onPageSizeChange={snippetsPagination.setPageSize}
                        pageSizeOptions={[8, 16, 32]}
                        hideWhenSinglePage
                      />
                    </>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Integrações do Painel</CardTitle>
                <CardDescription>
                  Atalhos rápidos para os módulos externos conectados a esta VM.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded-lg border px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <Database className="h-4 w-4 text-emerald-500" />
                    <span className="font-medium">MongoDB Atlas</span>
                  </div>
                  <Badge variant={mongoStatus === 'connected' ? 'success' : 'secondary'}>
                    {mongoStatus}
                  </Badge>
                </div>

                <Link
                  to="/domains"
                  className="flex items-center justify-between rounded-lg border px-3 py-2.5 transition-colors hover:bg-accent/50"
                >
                  <div className="flex items-center gap-2">
                    <Cloud className="h-4 w-4 text-sky-500" />
                    <div>
                      <p className="font-medium text-foreground">Cloudflare Tunnel & DNS</p>
                      <p className="text-[11px] text-muted-foreground">Rotas públicas e CNAMEs</p>
                    </div>
                  </div>
                  <span className="text-primary">Abrir →</span>
                </Link>

                <Link
                  to="/monitoring?tab=alerts"
                  className="flex items-center justify-between rounded-lg border px-3 py-2.5 transition-colors hover:bg-accent/50"
                >
                  <div className="flex items-center gap-2">
                    <Bell className="h-4 w-4 text-amber-500" />
                    <div>
                      <p className="font-medium text-foreground">Alertas Discord & Telegram</p>
                      <p className="text-[11px] text-muted-foreground">Regras de CPU, RAM, Disco e Pods</p>
                    </div>
                  </div>
                  <span className="text-primary">Abrir →</span>
                </Link>

                <Link
                  to="/backups"
                  className="flex items-center justify-between rounded-lg border px-3 py-2.5 transition-colors hover:bg-accent/50"
                >
                  <div className="flex items-center gap-2">
                    <HardDrive className="h-4 w-4 text-violet-500" />
                    <div>
                      <p className="font-medium text-foreground">Backups S3 / R2</p>
                      <p className="text-[11px] text-muted-foreground">Snapshots off-site automáticos</p>
                    </div>
                  </div>
                  <span className="text-primary">Abrir →</span>
                </Link>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
        {/* ABA: APARÊNCIA & TEMAS */}
        <TabsContent value="appearance">
          <SettingsAppearanceTab />
        </TabsContent>
        {/* ABA 5: BANCO DE DADOS DO PAINEL (MONGODB) */}
        <TabsContent value="database">
          <PanelDatabaseTab isOwner={Boolean(session?.isOwner)} />
        </TabsContent>
        {/* ABA 6: BACKUP & RESTORE CRIPTOGRAFADO DE CONFIGURAÇÕES */}
        <TabsContent value="config-backup">
          <PanelConfigTransferTab isOwner={Boolean(session?.isOwner)} />
        </TabsContent>
        <SettingsSidebarTab />
      </Tabs>
    </div>
  );
}
