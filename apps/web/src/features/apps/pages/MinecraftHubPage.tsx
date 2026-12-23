import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Clock,
  Download,
  Gamepad2,
  Globe,
  Package,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Search,
  Send,
  Settings2,
  Sliders,
  Square,
  Terminal,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import type { MinecraftConfig, MinecraftJsonConfigName } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { LazyCodeEditor } from '@/components/shared/LazyCodeEditor';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { useDraftStatus } from '@/core/hooks/use-draft-status';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { authApi } from '@/features/auth/api/auth.api';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { snippetsApi } from '@/features/settings/api/snippets.api';
import { appsApi } from '../api/apps.api';
import { MinecraftDiagnosticsPanel } from '../components/MinecraftDiagnosticsPanel';
import { MinecraftIdentityPanel } from '../components/MinecraftIdentityPanel';
import { MinecraftLogsPanel } from '../components/MinecraftLogsPanel';
import { MinecraftModrinthPanel } from '../components/MinecraftModrinthPanel';
import { MinecraftPlayersPanel } from '../components/MinecraftPlayersPanel';

interface RconHistoryItem {
  id: string;
  ts: string;
  command: string;
  output: string;
  isError?: boolean;
}

interface PropRow {
  rowId: string;
  key: string;
  value: string;
}

const RCON_QUICK_COMMANDS = ['list', 'save-all', 'whitelist list', 'time set day', 'weather clear'];

const JSON_FILES: MinecraftJsonConfigName[] = [
  'ops.json',
  'whitelist.json',
  'banned-players.json',
  'banned-ips.json',
];

export function MinecraftHubPage() {
  const qc = useQueryClient();
  const { theme } = useTheme();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();

  const modInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState('console');
  const [iconVersion, setIconVersion] = useState(1);

  // Dialog de Reinício/Desligamento Gracioso com Countdown
  const [gracefulOpen, setGracefulOpen] = useState(false);
  const [gracefulAction, setGracefulAction] = useState<'restart' | 'stop'>('restart');
  const [gracefulSeconds, setGracefulSeconds] = useState(15);
  const [gracefulReason, setGracefulReason] = useState('');

  // Config modal
  const [configOpen, setConfigOpen] = useState(false);
  const [cfgForm, setCfgForm] = useState<MinecraftConfig>({
    namespace: '',
    workloadKind: 'deployment',
    workloadName: '',
    containerName: '',
    serverDir: '',
    backupsDir: '',
  });

  // RCON
  const [rconCmd, setRconCmd] = useState('');
  const [rconHistory, setRconHistory] = useState<RconHistoryItem[]>([]);

  // Mods & Backups filters + upload progress
  const [modSearch, setModSearch] = useState('');
  const [modStatusFilter, setModStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [modSort, setModSort] = useState<'name' | 'size' | 'date'>('name');
  const [backupSearch, setBackupSearch] = useState('');
  const [modUploadPct, setModUploadPct] = useState<number | null>(null);
  const [backupUploadPct, setBackupUploadPct] = useState<number | null>(null);

  // Properties & JSON config editors
  const [propEntries, setPropEntries] = useState<PropRow[]>([]);
  const propsDraft = useDraftStatus();
  const [propFilter, setPropFilter] = useState('');
  const [selectedJsonFile, setSelectedJsonFile] = useState<MinecraftJsonConfigName>('ops.json');
  const [jsonText, setJsonText] = useState('[]\n');
  const jsonDraft = useDraftStatus();
  const loadedJsonFileRef = useRef<MinecraftJsonConfigName | null>(null);

  const snippetsQuery = useQuery({
    queryKey: queryKeys.snippets.list,
    queryFn: snippetsApi.list,
  });
  const rconSnippets = useMemo(
    () => (snippetsQuery.data ?? []).filter((s) => s.category === 'rcon'),
    [snippetsQuery.data],
  );

  const statusQuery = useQuery({
    queryKey: queryKeys.apps.minecraftStatus,
    queryFn: appsApi.getMinecraftStatus,
    refetchInterval: 10_000,
  });

  const configured = Boolean(statusQuery.data?.configured);
  const activeConfig = statusQuery.data?.config ?? null;

  const pingQuery = useQuery({
    queryKey: queryKeys.apps.minecraftPing,
    queryFn: appsApi.getMinecraftPing,
    enabled: configured,
    refetchInterval: 15_000,
  });

  const modsQuery = useQuery({
    queryKey: queryKeys.apps.minecraftMods,
    queryFn: appsApi.listMods,
    enabled: configured,
  });

  const propertiesQuery = useQuery({
    queryKey: queryKeys.apps.minecraftProperties,
    queryFn: appsApi.getProperties,
    enabled: configured,
  });

  const jsonQuery = useQuery({
    queryKey: queryKeys.apps.minecraftJson(selectedJsonFile),
    queryFn: () => appsApi.getJsonConfig(selectedJsonFile),
    enabled: configured,
  });

  const backupsQuery = useQuery({
    queryKey: queryKeys.apps.minecraftBackups,
    queryFn: appsApi.listBackups,
    enabled: configured,
  });

  useEffect(() => {
    if (propertiesQuery.data && !propsDraft.dirty) {
      setPropEntries(
        propertiesQuery.data.entries.map((e, idx) => ({
          rowId: `prop-${idx}-${e.key}`,
          key: e.key,
          value: e.value,
        })),
      );
    }
  }, [propertiesQuery.data, propsDraft.dirty]);

  useEffect(() => {
    if (jsonQuery.data && jsonQuery.data.fileName === selectedJsonFile) {
      if (loadedJsonFileRef.current === selectedJsonFile && jsonDraft.dirty) {
        return;
      }
      loadedJsonFileRef.current = selectedJsonFile;
      setJsonText(jsonQuery.data.raw);
      jsonDraft.discard();
    }
  }, [jsonQuery.data, selectedJsonFile, jsonDraft.dirty]);

  // Coordenadas do pod para o painel isolado de logs (montado apenas na aba Console)
  const podNs = activeConfig?.namespace;
  const podName = statusQuery.data?.podName;
  const containerName = activeConfig?.containerName;

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPlayers });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftMods });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftBackups });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftProperties });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftWorlds });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftCrashReports });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJvm });
    void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJson(selectedJsonFile) });
  };

  const openConfigDialog = () => {
    if (activeConfig) {
      setCfgForm(activeConfig);
    } else if (statusQuery.data?.candidates[0]) {
      const c = statusQuery.data.candidates[0];
      const serverDir = c.hostDataPath ?? '';
      const backupsDir = serverDir ? `${serverDir.replace(/\/[^/]+$/, '')}/backups` : '';
      setCfgForm({
        namespace: c.namespace,
        workloadKind: c.workloadKind,
        workloadName: c.workloadName,
        containerName: c.containerName,
        serverDir,
        backupsDir,
      });
    }
    setConfigOpen(true);
  };

  const saveConfigMutation = useMutation({
    mutationFn: () => appsApi.saveMinecraftConfig(cfgForm),
    onSuccess: () => {
      toast.success('Configuração do Hub Minecraft salva no MongoDB.');
      setConfigOpen(false);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar configuração.'),
  });

  const powerMutation = useMutation({
    mutationFn: (action: 'start' | 'stop' | 'restart') => appsApi.minecraftPower(action),
    onSuccess: (_, action) => {
      toast.success(
        action === 'start'
          ? 'Servidor iniciando (replicas=1)...'
          : action === 'stop'
            ? 'Servidor desligando (replicas=0)...'
            : 'Rollout restart enviado ao servidor.',
      );
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no controle de energia.'),
  });

  const gracefulPowerMutation = useMutation({
    mutationFn: () =>
      appsApi.minecraftGracefulPower({
        action: gracefulAction,
        countdownSeconds: gracefulSeconds,
        reason: gracefulReason.trim() || undefined,
      }),
    onSuccess: (res) => {
      toast.success(res.message);
      setGracefulOpen(false);
      setGracefulReason('');
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao agendar ação graciosa.'),
  });

  const rconMutation = useMutation({
    mutationFn: (cmd: string) => appsApi.minecraftRcon(cmd),
    onSuccess: (res) => {
      setRconHistory((prev) => [
        ...prev.slice(-49),
        {
          id: `${Date.now()}`,
          ts: new Date().toLocaleTimeString('pt-BR'),
          command: res.command,
          output: res.output,
        },
      ]);
      setRconCmd('');
    },
    onError: (err, cmd) => {
      const msg = err instanceof ApiClientError ? err.message : 'Erro ao executar RCON.';
      setRconHistory((prev) => [
        ...prev.slice(-49),
        {
          id: `${Date.now()}`,
          ts: new Date().toLocaleTimeString('pt-BR'),
          command: cmd,
          output: msg,
          isError: true,
        },
      ]);
      toast.error(msg);
    },
  });

  const toggleModMutation = useMutation({
    mutationFn: ({ fileName, enable }: { fileName: string; enable: boolean }) =>
      appsApi.toggleMod(fileName, enable),
    onSuccess: (_, { fileName, enable }) => {
      toast.success(`Mod ${fileName} ${enable ? 'ativado' : 'desativado'} (reinicie o servidor para aplicar).`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftMods });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alternar mod.'),
  });

  const deleteModMutation = useMutation({
    mutationFn: (fileName: string) => appsApi.deleteMod(fileName),
    onSuccess: (_, fileName) => {
      toast.success(`Mod ${fileName} removido.`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftMods });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover mod.'),
  });

  const savePropertiesMutation = useMutation({
    mutationFn: (vars: { entries: Array<{ key: string; value: string }>; revision: number }) =>
      appsApi.updateProperties(vars.entries),
    onSuccess: (saved, vars) => {
      qc.setQueryData(queryKeys.apps.minecraftProperties, saved);
      propsDraft.markSaved(vars.revision);
      toast.success('server.properties salvo com sucesso.');
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftProperties });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPlayers });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar server.properties.'),
  });

  const saveJsonMutation = useMutation({
    mutationFn: (vars: { fileName: MinecraftJsonConfigName; raw: string; revision: number }) =>
      appsApi.updateJsonConfig(vars.fileName, vars.raw),
    onSuccess: (saved, vars) => {
      qc.setQueryData(queryKeys.apps.minecraftJson(vars.fileName), saved);
      if (loadedJsonFileRef.current === vars.fileName) {
        jsonDraft.markSaved(vars.revision);
      }
      toast.success(`${vars.fileName} salvo com sucesso.`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJson(vars.fileName) });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPlayers });
    },
    onError: (err, vars) =>
      toast.error(err instanceof ApiClientError ? err.message : `Erro ao salvar ${vars.fileName}.`),
  });

  const createBackupMutation = useMutation({
    mutationFn: appsApi.createBackup,
    onSuccess: (res) => {
      toast.success(res.message);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftBackups });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar backup.'),
  });

  const restoreBackupMutation = useMutation({
    mutationFn: (fileName: string) => appsApi.restoreBackup(fileName),
    onSuccess: (res) => {
      toast.success(res.message);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao restaurar backup.'),
  });

  const deleteBackupMutation = useMutation({
    mutationFn: (fileName: string) => appsApi.deleteBackup(fileName),
    onSuccess: (_, fileName) => {
      toast.success(`Backup ${fileName} removido.`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftBackups });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover backup.'),
  });

  const handleUploadMod = async (file: File | undefined) => {
    if (!file) return;
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    setModUploadPct(0);
    try {
      const uploaded = await appsApi.uploadMod(file, setModUploadPct);
      toast.success(`Mod ${uploaded.fileName} enviado (${formatBytes(uploaded.sizeBytes)}).`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftMods });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha no upload do mod.');
    } finally {
      setModUploadPct(null);
    }
  };

  const handleUploadBackup = async (file: File | undefined) => {
    if (!file) return;
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    setBackupUploadPct(0);
    try {
      const uploaded = await appsApi.uploadBackup(file, setBackupUploadPct);
      toast.success(`Backup ${uploaded.fileName} enviado (${formatBytes(uploaded.sizeBytes)}).`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftBackups });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftStatus });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha no upload do backup.');
    } finally {
      setBackupUploadPct(null);
    }
  };

  const handleDownloadBackup = async (fileName: string, sizeBytes?: number) => {
    const freshSession = await qc
      .fetchQuery({
        queryKey: queryKeys.auth.session,
        queryFn: authApi.getSession,
        staleTime: 0,
      })
      .catch(() => session);
    if (!isSudoValid(freshSession)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    const url = appsApi.backupDownloadUrl(fileName);
    if (typeof sizeBytes === 'number' && sizeBytes > 0 && sizeBytes <= 200 * 1024 * 1024) {
      try {
        await apiClient.downloadFile(url, fileName);
      } catch (err) {
        toast.error(err instanceof ApiClientError ? err.message : 'Erro ao baixar backup.');
      }
      return;
    }
    // Backups multi-GB fazem streaming direto para disco no navegador sem estourar RAM
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const filteredMods = useMemo(() => {
    const q = modSearch.trim().toLowerCase();
    const list = (modsQuery.data ?? []).filter((m) => {
      if (modStatusFilter === 'enabled' && !m.enabled) return false;
      if (modStatusFilter === 'disabled' && m.enabled) return false;
      return !q || m.fileName.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (modSort === 'size') return b.sizeBytes - a.sizeBytes;
      if (modSort === 'date') return b.modifiedAt.localeCompare(a.modifiedAt);
      return a.fileName.localeCompare(b.fileName);
    });
  }, [modsQuery.data, modSearch, modStatusFilter, modSort]);

  const modsPagination = usePagination(filteredMods, {
    defaultPageSize: 25,
    resetKey: `${modSearch}|${modStatusFilter}|${modSort}`,
  });

  const filteredBackups = useMemo(() => {
    const q = backupSearch.trim().toLowerCase();
    return (backupsQuery.data ?? []).filter((bk) => !q || bk.fileName.toLowerCase().includes(q));
  }, [backupsQuery.data, backupSearch]);

  const backupsPagination = usePagination(filteredBackups, {
    defaultPageSize: 15,
    resetKey: backupSearch,
  });

  const filteredProps = useMemo(() => {
    const q = propFilter.trim().toLowerCase();
    return propEntries.filter(
      (item) => !q || item.key.toLowerCase().includes(q) || item.value.toLowerCase().includes(q),
    );
  }, [propEntries, propFilter]);

  const jsonReady = Boolean(jsonQuery.data && jsonQuery.data.fileName === selectedJsonFile && !jsonQuery.isFetching);

  const st = statusQuery.data;
  const ping = pingQuery.data;
  const isOnline = Boolean(st && st.readyReplicas > 0 && st.podPhase === 'Running');

  return (
    <div className="space-y-4">
      <PageHeader
        title="Hub Minecraft"
        description="Console RCON + logs ao vivo, identidade visual (ícone 64×64 e MOTD), jogadores & ACLs, Modrinth, mundos/crash/JVM e backups."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={openConfigDialog}>
              <Settings2 className="h-3.5 w-3.5" /> Configurar Alvo
            </Button>
            <Button size="sm" variant="outline" onClick={refreshAll}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {statusQuery.isError ? (
        <QueryErrorCard
          error={statusQuery.error}
          title="Erro ao consultar status do Hub Minecraft"
          onRetry={() => void statusQuery.refetch()}
          isRetrying={statusQuery.isFetching}
        />
      ) : statusQuery.isLoading ? (
        <Skeleton className="h-44 w-full" />
      ) : !configured || !st?.config ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Gamepad2 className="h-5 w-5 text-primary" /> Nenhum servidor Minecraft detectado automaticamente
            </CardTitle>
            <CardDescription>
              Quando conectado ao K3s da VM, o painel detecta automaticamente workloads com imagem Minecraft e volume{' '}
              <code>/data</code>. Você também pode configurar manualmente o alvo abaixo.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={openConfigDialog}>
              <Settings2 className="h-4 w-4" /> Configurar Servidor Minecraft (PIN)
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Barra de Status & Energia */}
          <Card>
            <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted/40">
                  {st.hasIcon ? (
                    <img
                      src={appsApi.minecraftIconUrl(iconVersion)}
                      alt={st.config.workloadName}
                      className="h-12 w-12 object-cover"
                    />
                  ) : (
                    <Gamepad2 className="h-6 w-6 text-primary" />
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold">
                      {st.config.namespace} / {st.config.workloadName}
                    </span>
                    <Badge variant={isOnline ? 'success' : st.desiredReplicas > 0 ? 'warning' : 'secondary'}>
                      {isOnline ? 'Online' : st.desiredReplicas > 0 ? st.podPhase ?? 'Iniciando' : 'Offline'}
                    </Badge>
                    {ping?.online && (
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {ping.playersOnline}/{ping.playersMax} jogadores
                        {ping.latencyMs ? ` · ${ping.latencyMs}ms` : ''}
                      </Badge>
                    )}
                    {(st.detectedLoader || st.detectedMcVersion) && (
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {[st.detectedLoader, st.detectedMcVersion].filter(Boolean).join(' ')}
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
                    <span>Pod: {st.podName ?? '—'}</span>
                    <span>Mods: {st.modsCount} ativos / {st.disabledModsCount} inativos</span>
                    <span>Backups: {st.backupsCount}</span>
                    <span className="truncate">Dir: {st.config.serverDir}</span>
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={powerMutation.isPending || st.desiredReplicas > 0}
                  onClick={() => powerMutation.mutate('start')}
                >
                  <Play className="h-3.5 w-3.5 text-emerald-500" /> Ligar (PIN)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={powerMutation.isPending || gracefulPowerMutation.isPending || st.desiredReplicas === 0}
                  onClick={() => {
                    setGracefulAction('restart');
                    setGracefulSeconds(15);
                    setGracefulOpen(true);
                  }}
                >
                  <Clock className="h-3.5 w-3.5" /> Reinício c/ Aviso
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={powerMutation.isPending || st.desiredReplicas === 0}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Reiniciar o servidor Minecraft agora?',
                        description:
                          'O mundo será salvo antes do reinício, mas jogadores conectados serão desconectados temporariamente.',
                        confirmLabel: 'Reiniciar Agora',
                      })
                    ) {
                      powerMutation.mutate('restart');
                    }
                  }}
                >
                  <RotateCw className="h-3.5 w-3.5" /> Reiniciar (PIN)
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={powerMutation.isPending || st.desiredReplicas === 0}
                  onClick={async () => {
                    if (await confirm('Desligar o servidor Minecraft (scale=0)?')) {
                      powerMutation.mutate('stop');
                    }
                  }}
                >
                  <Square className="h-3.5 w-3.5" /> Desligar (PIN)
                </Button>
              </div>
            </CardContent>
          </Card>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
            <TabsList className="flex-wrap">
              <TabsTrigger value="console" className="gap-1.5">
                <Terminal className="h-3.5 w-3.5" /> Console &amp; Logs
              </TabsTrigger>
              <TabsTrigger value="players" className="gap-1.5">
                <Users className="h-3.5 w-3.5" /> Jogadores
                {ping?.online && (
                  <Badge variant="secondary" className="ml-0.5 h-4 px-1.5 font-mono text-[10px]">
                    {ping.playersOnline}
                  </Badge>
                )}
              </TabsTrigger>
              <TabsTrigger value="configs" className="gap-1.5">
                <Sliders className="h-3.5 w-3.5" /> Identidade &amp; Configs
              </TabsTrigger>
              <TabsTrigger value="mods" className="gap-1.5">
                <Package className="h-3.5 w-3.5" /> Mods &amp; Modrinth ({st.modsCount + st.disabledModsCount})
              </TabsTrigger>
              <TabsTrigger value="diagnostics" className="gap-1.5">
                <Globe className="h-3.5 w-3.5" /> Mundos, Crash &amp; JVM
              </TabsTrigger>
              <TabsTrigger value="backups" className="gap-1.5">
                <Archive className="h-3.5 w-3.5" /> Backups ({st.backupsCount})
              </TabsTrigger>
            </TabsList>

            {/* CONSOLE RCON + LOGS LADO A LADO */}
            <TabsContent value="console">
              <div className="grid items-start gap-4 lg:grid-cols-2">
                {/* RCON */}
                <Card className="flex flex-col">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm">Console RCON (via K8s Exec sem shell)</CardTitle>
                    <CardDescription className="text-xs">
                      Envia comandos diretamente ao <code>rcon-cli</code> do pod ativo (exige PIN).
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-3">
                    <div className="flex flex-wrap gap-1.5">
                      {RCON_QUICK_COMMANDS.map((cmd) => (
                        <Button
                          key={cmd}
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2 font-mono text-[11px]"
                          disabled={!isOnline || rconMutation.isPending}
                          onClick={() => rconMutation.mutate(cmd)}
                        >
                          /{cmd}
                        </Button>
                      ))}
                      {rconSnippets.map((snippet) => (
                        <Button
                          key={snippet.id}
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 font-mono text-[11px]"
                          disabled={!isOnline || rconMutation.isPending}
                          onClick={() => rconMutation.mutate(snippet.command)}
                          title={snippet.command}
                        >
                          {snippet.name}
                        </Button>
                      ))}
                    </div>

                    <div className="h-80 overflow-y-auto rounded-md border bg-zinc-950 p-3 font-mono text-xs text-zinc-100">
                      {rconHistory.length === 0 ? (
                        <p className="text-zinc-500">
                          {isOnline
                            ? 'Digite um comando RCON abaixo ou use os atalhos acima.'
                            : 'Servidor offline. Ligue o servidor para usar RCON.'}
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {rconHistory.map((item) => (
                            <div key={item.id} className="space-y-0.5">
                              <div className="text-emerald-400">
                                <span className="text-zinc-500">[{item.ts}]</span> &gt; /{item.command}
                              </div>
                              <pre
                                className={`whitespace-pre-wrap break-words pl-3 text-[11px] ${
                                  item.isError ? 'text-rose-400' : 'text-zinc-200'
                                }`}
                              >
                                {item.output}
                              </pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (rconCmd.trim()) rconMutation.mutate(rconCmd.trim());
                      }}
                    >
                      <Input
                        value={rconCmd}
                        onChange={(e) => setRconCmd(e.target.value)}
                        placeholder="Ex: say Olá jogadores! ou op NomeJogador"
                        disabled={!isOnline || rconMutation.isPending}
                        className="font-mono text-xs"
                      />
                      <Button type="submit" size="sm" disabled={!isOnline || !rconCmd.trim() || rconMutation.isPending}>
                        <Send className="h-3.5 w-3.5" />
                      </Button>
                    </form>
                  </CardContent>
                </Card>

                {/* LIVE LOGS (componente isolado — monta somente com a aba Console ativa) */}
                {activeTab === 'console' && (
                  <MinecraftLogsPanel
                    podNs={podNs}
                    podName={podName}
                    containerName={containerName}
                  />
                )}
              </div>
            </TabsContent>

            {/* JOGADORES & ACESSO */}
            <TabsContent value="players">
              {activeTab === 'players' && (
                <MinecraftPlayersPanel properties={propertiesQuery.data} />
              )}
            </TabsContent>

            {/* MODS & MODRINTH */}
            <TabsContent value="mods" className="space-y-4">
              <MinecraftModrinthPanel
                detectedLoader={st.detectedLoader}
                detectedMcVersion={st.detectedMcVersion}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-72">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={modSearch}
                      onChange={(e) => setModSearch(e.target.value)}
                      placeholder="Filtrar mods (.jar)..."
                      aria-label="Filtrar mods"
                      className="pl-8 font-mono text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['all', 'Todos'],
                        ['enabled', 'Ativos'],
                        ['disabled', 'Desativados'],
                      ] as const
                    ).map(([val, label]) => (
                      <Button
                        key={val}
                        type="button"
                        size="sm"
                        variant={modStatusFilter === val ? 'default' : 'outline'}
                        className="h-8 px-2.5 text-xs"
                        onClick={() => setModStatusFilter(val)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <select
                    aria-label="Ordenar mods"
                    value={modSort}
                    onChange={(e) => setModSort(e.target.value as 'name' | 'size' | 'date')}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="name">Ordenar: Nome</option>
                    <option value="size">Ordenar: Maior tamanho</option>
                    <option value="date">Ordenar: Mais recente</option>
                  </select>
                </div>
                <div>
                  <Button
                    size="sm"
                    disabled={modUploadPct !== null}
                    onClick={() => modInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" /> Enviar Mod .jar (PIN)
                  </Button>
                  <input
                    ref={modInputRef}
                    type="file"
                    accept=".jar"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadMod(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {modUploadPct !== null && (
                <div className="space-y-1">
                  <div className="flex justify-between font-mono text-xs text-muted-foreground">
                    <span>Enviando .jar via streaming...</span>
                    <span>{modUploadPct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary transition-all" style={{ width: `${modUploadPct}%` }} />
                  </div>
                </div>
              )}

              <Card>
                <CardContent className="p-0">
                  {modsQuery.isError ? (
                    <div className="p-4">
                      <QueryErrorCard
                        error={modsQuery.error}
                        title="Erro ao listar mods"
                        onRetry={() => void modsQuery.refetch()}
                        isRetrying={modsQuery.isFetching}
                      />
                    </div>
                  ) : modsQuery.isLoading ? (
                    <div className="p-4">
                      <Skeleton className="h-44 w-full" />
                    </div>
                  ) : filteredMods.length === 0 ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">
                      Nenhum arquivo .jar encontrado para os filtros aplicados.
                    </p>
                  ) : (
                    <>
                      <div className="divide-y font-mono text-xs">
                        {modsPagination.pageItems.map((mod) => (
                          <div key={`${mod.enabled}-${mod.fileName}`} className="flex items-center justify-between gap-3 px-4 py-2.5">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-semibold">{mod.fileName}</span>
                                <Badge variant={mod.enabled ? 'success' : 'secondary'}>
                                  {mod.enabled ? 'Ativo' : 'Desativado'}
                                </Badge>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {formatBytes(mod.sizeBytes)} · {formatDateTime(mod.modifiedAt)}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-3">
                              <Switch
                                checked={mod.enabled}
                                aria-label={`${mod.enabled ? 'Desativar' : 'Ativar'} mod ${mod.fileName}`}
                                disabled={toggleModMutation.isPending}
                                onCheckedChange={(checked) =>
                                  toggleModMutation.mutate({ fileName: mod.fileName, enable: checked })
                                }
                              />
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-rose-500"
                                title="Excluir Mod (PIN)"
                                aria-label={`Excluir mod ${mod.fileName}`}
                                disabled={deleteModMutation.isPending}
                                onClick={async () => {
                                  if (await confirm(`Excluir mod "${mod.fileName}"?`)) {
                                    deleteModMutation.mutate(mod.fileName);
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="px-4 pb-3">
                        <DataTablePagination
                          page={modsPagination.page}
                          pageSize={modsPagination.pageSize}
                          total={modsPagination.total}
                          onPageChange={modsPagination.setPage}
                          onPageSizeChange={modsPagination.setPageSize}
                        />
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* IDENTIDADE & CONFIGS VISUAIS */}
            <TabsContent value="configs" className="space-y-4">
              <MinecraftIdentityPanel
                serverName={st.config.workloadName}
                hasIcon={st.hasIcon}
                iconVersion={iconVersion}
                onIconChanged={() => setIconVersion((v) => v + 1)}
                ping={ping}
                properties={propertiesQuery.data}
              />
              <div className="grid items-start gap-4 lg:grid-cols-2">
                {/* server.properties */}
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <CardTitle className="font-mono text-sm">server.properties</CardTitle>
                        <CardDescription className="text-xs">
                          Preserva comentários originais ao salvar (PIN).
                        </CardDescription>
                      </div>
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setPropFilter('');
                            propsDraft.touch();
                            setPropEntries((prev) => [
                              { rowId: `new-${Date.now()}-${Math.random()}`, key: '', value: '' },
                              ...prev,
                            ]);
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          disabled={
                            savePropertiesMutation.isPending ||
                            propertiesQuery.isLoading ||
                            propertiesQuery.isError ||
                            !propertiesQuery.data ||
                            propEntries.filter((e) => e.key.trim().length > 0).length === 0
                          }
                          onClick={() => {
                            const cleaned = propEntries
                              .map((e) => ({ key: e.key.trim(), value: e.value }))
                              .filter((e) => e.key.length > 0);
                            savePropertiesMutation.mutate({
                              entries: cleaned,
                              revision: propsDraft.currentRevision(),
                            });
                          }}
                        >
                          <Save className="h-3.5 w-3.5" /> Salvar
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {propertiesQuery.isError ? (
                      <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-500">
                        Erro ao carregar <code>server.properties</code>. Recarregue antes de editar para evitar perda de dados.
                      </div>
                    ) : propertiesQuery.isLoading ? (
                      <Skeleton className="h-48 w-full" />
                    ) : (
                      <>
                    <Input
                      value={propFilter}
                      onChange={(e) => setPropFilter(e.target.value)}
                      placeholder="Filtrar propriedade (ex: motd, max-players, difficulty)..."
                      className="h-8 font-mono text-xs"
                    />
                    <div className="max-h-96 space-y-1.5 overflow-y-auto pr-1">
                      {filteredProps.map((item) => (
                        <div key={item.rowId} className="grid grid-cols-[1fr_1fr_auto] gap-2">
                          <Input
                            value={item.key}
                            onChange={(e) => {
                              propsDraft.touch();
                              setPropEntries((prev) =>
                                prev.map((p) => (p.rowId === item.rowId ? { ...p, key: e.target.value } : p)),
                              );
                            }}
                            className="h-8 font-mono text-xs"
                            placeholder="chave"
                          />
                          <Input
                            value={item.value}
                            onChange={(e) => {
                              propsDraft.touch();
                              setPropEntries((prev) =>
                                prev.map((p) => (p.rowId === item.rowId ? { ...p, value: e.target.value } : p)),
                              );
                            }}
                            className="h-8 font-mono text-xs"
                            placeholder="valor"
                          />
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-rose-500"
                            title="Remover propriedade"
                            onClick={() => {
                              propsDraft.touch();
                              setPropEntries((prev) => prev.filter((p) => p.rowId !== item.rowId));
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                      </>
                    )}
                  </CardContent>
                </Card>

                {/* ops.json / whitelist.json / banned-players.json */}
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {JSON_FILES.map((name) => (
                          <Button
                            key={name}
                            size="sm"
                            variant={selectedJsonFile === name ? 'default' : 'outline'}
                            className="h-7 px-2 font-mono text-[11px]"
                            onClick={async () => {
                              if (name === selectedJsonFile) return;
                              if (jsonDraft.dirty) {
                                const ok = await confirm({
                                  title: 'Descartar alterações não salvas?',
                                  description: `Você possui edições não salvas em ${selectedJsonFile}. Deseja descartar e abrir ${name}?`,
                                  confirmLabel: 'Descartar',
                                });
                                if (!ok) return;
                              }
                              jsonDraft.discard();
                              loadedJsonFileRef.current = null;
                              setSelectedJsonFile(name);
                            }}
                          >
                            {name}
                          </Button>
                        ))}
                      </div>
                      <Button
                        size="sm"
                        disabled={!jsonReady || saveJsonMutation.isPending}
                        onClick={() =>
                          saveJsonMutation.mutate({
                            fileName: selectedJsonFile,
                            raw: jsonText,
                            revision: jsonDraft.currentRevision(),
                          })
                        }
                      >
                        <Save className="h-3.5 w-3.5" /> Salvar JSON
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="p-0">
                    {jsonQuery.isError ? (
                      <div className="p-4 text-xs text-rose-500">
                        Erro ao carregar <code>{selectedJsonFile}</code>:{' '}
                        {jsonQuery.error instanceof ApiClientError
                          ? jsonQuery.error.message
                          : 'falha na requisição.'}
                      </div>
                    ) : !jsonReady ? (
                      <div className="p-4">
                        <Skeleton className="h-[380px] w-full" />
                      </div>
                    ) : (
                      <LazyCodeEditor
                        value={jsonText}
                        language="json"
                        height="415px"
                        themeMode={theme}
                        onChange={(val) => {
                          jsonDraft.touch();
                          setJsonText(val);
                        }}
                        className="text-xs"
                      />
                    )}
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* MUNDOS, CRASH REPORTS & JVM */}
            <TabsContent value="diagnostics">
              {activeTab === 'diagnostics' && <MinecraftDiagnosticsPanel />}
            </TabsContent>

            {/* BACKUPS & RESTORE */}
            <TabsContent value="backups" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      value={backupSearch}
                      onChange={(e) => setBackupSearch(e.target.value)}
                      placeholder="Filtrar backups..."
                      aria-label="Filtrar backups do Minecraft"
                      className="h-8 pl-8 font-mono text-xs"
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Restore seguro: desliga o pod → backup de segurança → valida Zip Slip → extrai → religa.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={backupUploadPct !== null}
                    onClick={() => backupInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" /> Enviar .tar.gz (PIN)
                  </Button>
                  <Button
                    size="sm"
                    disabled={createBackupMutation.isPending}
                    onClick={() => createBackupMutation.mutate()}
                  >
                    <Archive className="h-3.5 w-3.5" />{' '}
                    {createBackupMutation.isPending ? 'Gerando backup...' : 'Criar Backup Agora (PIN)'}
                  </Button>
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept=".tar.gz,.tgz"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadBackup(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              {backupUploadPct !== null && (
                <div className="space-y-1">
                  <div className="flex justify-between font-mono text-xs text-muted-foreground">
                    <span>Enviando backup .tar.gz via streaming...</span>
                    <span>{backupUploadPct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-primary transition-all" style={{ width: `${backupUploadPct}%` }} />
                  </div>
                </div>
              )}

              <Card>
                <CardContent className="p-0">
                  {backupsQuery.isError ? (
                    <div className="p-4">
                      <QueryErrorCard
                        error={backupsQuery.error}
                        title="Erro ao listar backups"
                        onRetry={() => void backupsQuery.refetch()}
                        isRetrying={backupsQuery.isFetching}
                      />
                    </div>
                  ) : backupsQuery.isLoading ? (
                    <div className="p-4">
                      <Skeleton className="h-44 w-full" />
                    </div>
                  ) : !filteredBackups.length ? (
                    <p className="py-12 text-center text-sm text-muted-foreground">
                      Nenhum backup encontrado em <span className="font-mono">{st.config.backupsDir}</span>.
                    </p>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                              <th className="px-4 py-2.5">Arquivo</th>
                              <th className="px-4 py-2.5">Tamanho</th>
                              <th className="px-4 py-2.5">Data</th>
                              <th className="px-4 py-2.5 text-right">Ações</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y font-mono tabular-nums">
                            {backupsPagination.pageItems.map((bk) => (
                              <tr key={bk.fileName} className="hover:bg-muted/30">
                                <td className="px-4 py-2.5">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold">{bk.fileName}</span>
                                    {bk.isSafetyBackup && <Badge variant="warning">Segurança</Badge>}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap px-4 py-2.5">{formatBytes(bk.sizeBytes)}</td>
                                <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                                  {formatDateTime(bk.createdAt)}
                                </td>
                                <td className="whitespace-nowrap px-4 py-2.5 text-right">
                                  <div className="inline-flex gap-1">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2"
                                      title="Baixar backup (PIN)"
                                      aria-label={`Baixar backup ${bk.fileName}`}
                                      onClick={() => void handleDownloadBackup(bk.fileName, bk.sizeBytes)}
                                    >
                                      <Download className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-2 text-xs"
                                      disabled={restoreBackupMutation.isPending}
                                      onClick={async () => {
                                        if (
                                          await confirm({
                                            title: `Restaurar mundo "${bk.fileName}"?`,
                                            description:
                                              'O servidor será desligado, um backup de segurança do mundo atual será salvo e o servidor será religado automaticamente.',
                                            confirmLabel: 'Restaurar Mundo',
                                          })
                                        ) {
                                          restoreBackupMutation.mutate(bk.fileName);
                                        }
                                      }}
                                    >
                                      <RotateCcw className="h-3 w-3" /> Restaurar
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 px-2 text-rose-500"
                                      aria-label={`Excluir backup ${bk.fileName}`}
                                      disabled={deleteBackupMutation.isPending}
                                      onClick={async () => {
                                        if (await confirm(`Excluir backup "${bk.fileName}"?`)) {
                                          deleteBackupMutation.mutate(bk.fileName);
                                        }
                                      }}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="px-4 pb-3">
                        <DataTablePagination
                          page={backupsPagination.page}
                          pageSize={backupsPagination.pageSize}
                          total={backupsPagination.total}
                          onPageChange={backupsPagination.setPage}
                          onPageSizeChange={backupsPagination.setPageSize}
                        />
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </>
      )}

      {/* Dialog Reinício / Desligamento Gracioso com Countdown In-Game */}
      <Dialog open={gracefulOpen} onOpenChange={setGracefulOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Clock className="h-4 w-4 text-primary" />
              Reinício ou Desligamento Gracioso (com aviso in-game)
            </DialogTitle>
            <DialogDescription className="text-xs">
              Envia contagem regressiva via <code>/say</code> e barra de ação (<code>/title actionbar</code>), executa{' '}
              <code>save-all flush</code> e aplica a ação com segurança.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                size="sm"
                variant={gracefulAction === 'restart' ? 'default' : 'outline'}
                onClick={() => setGracefulAction('restart')}
              >
                <RotateCw className="h-3.5 w-3.5" /> Reiniciar
              </Button>
              <Button
                type="button"
                size="sm"
                variant={gracefulAction === 'stop' ? 'destructive' : 'outline'}
                onClick={() => setGracefulAction('stop')}
              >
                <Square className="h-3.5 w-3.5" /> Desligar
              </Button>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Tempo de aviso prévio</label>
              <div className="flex flex-wrap gap-1.5">
                {[10, 15, 30, 60].map((sec) => (
                  <Button
                    key={sec}
                    type="button"
                    size="sm"
                    variant={gracefulSeconds === sec ? 'default' : 'outline'}
                    className="h-7 font-mono text-xs"
                    onClick={() => setGracefulSeconds(sec)}
                  >
                    {sec}s
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Motivo (opcional, exibido no chat)</label>
              <Input
                value={gracefulReason}
                onChange={(e) => setGracefulReason(e.target.value)}
                placeholder="Ex: Instalação de novo mod / manutenção"
                className="text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setGracefulOpen(false)}>
              Cancelar
            </Button>
            <Button
              size="sm"
              variant={gracefulAction === 'stop' ? 'destructive' : 'default'}
              disabled={gracefulPowerMutation.isPending}
              onClick={() => gracefulPowerMutation.mutate()}
            >
              {gracefulPowerMutation.isPending
                ? 'Agendando...'
                : `Iniciar Contagem (${gracefulSeconds}s) (PIN)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Configurar Alvo Minecraft (Dinâmico / MongoDB) */}
      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Configurar Alvo do Hub Minecraft</DialogTitle>
            <DialogDescription>
              Escolha um workload detectado no K3s ou informe os parâmetros manualmente (salvo no MongoDB).
            </DialogDescription>
          </DialogHeader>

          {Boolean(st?.candidates.length) && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Detectados no Cluster:</p>
              <div className="flex flex-wrap gap-1.5">
                {st!.candidates.map((c) => (
                  <Button
                    key={`${c.namespace}-${c.workloadName}`}
                    size="sm"
                    variant="secondary"
                    className="h-7 font-mono text-[11px]"
                    onClick={() => {
                      const sDir = c.hostDataPath ?? '';
                      const bDir = sDir ? `${sDir.replace(/\/[^/]+$/, '')}/backups` : '';
                      setCfgForm({
                        namespace: c.namespace,
                        workloadKind: c.workloadKind,
                        workloadName: c.workloadName,
                        containerName: c.containerName,
                        serverDir: sDir,
                        backupsDir: bDir,
                      });
                    }}
                  >
                    {c.namespace}/{c.workloadName}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-3 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Namespace</label>
                <Input
                  value={cfgForm.namespace}
                  onChange={(e) => setCfgForm((p) => ({ ...p, namespace: e.target.value }))}
                  placeholder="minecraft-server"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Tipo</label>
                <select
                  value={cfgForm.workloadKind}
                  onChange={(e) =>
                    setCfgForm((p) => ({
                      ...p,
                      workloadKind: e.target.value as 'deployment' | 'statefulset',
                    }))
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                >
                  <option value="deployment">deployment</option>
                  <option value="statefulset">statefulset</option>
                </select>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Workload</label>
                <Input
                  value={cfgForm.workloadName}
                  onChange={(e) => setCfgForm((p) => ({ ...p, workloadName: e.target.value }))}
                  placeholder="meu-servidor"
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Container</label>
                <Input
                  value={cfgForm.containerName}
                  onChange={(e) => setCfgForm((p) => ({ ...p, containerName: e.target.value }))}
                  placeholder="minecraft"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Diretório de Dados do Servidor</label>
              <Input
                value={cfgForm.serverDir}
                onChange={(e) => setCfgForm((p) => ({ ...p, serverDir: e.target.value }))}
                placeholder="/caminho/para/minecraft/data"
                className="font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Diretório de Backups</label>
              <Input
                value={cfgForm.backupsDir}
                onChange={(e) => setCfgForm((p) => ({ ...p, backupsDir: e.target.value }))}
                placeholder="/caminho/para/minecraft/backups"
                className="font-mono text-xs"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setConfigOpen(false)}>
              Cancelar
            </Button>
            <Button disabled={saveConfigMutation.isPending} onClick={() => saveConfigMutation.mutate()}>
              Salvar Configuração (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
