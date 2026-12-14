import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  CloudUpload,
  Download,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type { BackupSchedule, BackupS3Provider, BackupSourceType, RemoteBackupObject } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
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
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { usePanelPreferences } from '@/features/overview/hooks/use-overview';
import { backupsApi } from '../api/backups.api';

function formatUtcHourInTimezone(hourUtc: number, timeZone: string): string {
  const safeHour = Number.isFinite(hourUtc) ? Math.max(0, Math.min(23, Math.trunc(hourUtc))) : 0;
  const utcLabel = `${String(safeHour).padStart(2, '0')}:00 UTC`;
  try {
    const sample = new Date(Date.UTC(2026, 0, 15, safeHour, 0, 0));
    const local = new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(sample);
    if (timeZone === 'UTC' || timeZone === 'Etc/UTC') return utcLabel;
    return `${utcLabel} ≈ ${local} (${timeZone})`;
  } catch {
    return utcLabel;
  }
}

const SOURCE_LABELS: Record<BackupSourceType, string> = {
  'k3s-sqlite': 'K3s Datastore (SQLite)',
  'minecraft-world': 'Minecraft (/aplicacoes/minecraft)',
  directory: 'Diretório em /aplicacoes',
};

const SCHEDULE_LABELS: Record<BackupSchedule, string> = {
  manual: 'Manual',
  every6h: 'A cada 6 horas',
  daily: 'Diário',
  weekly: 'Semanal (Domingo)',
};

export function BackupsPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { data: prefs } = usePanelPreferences();
  const displayTimezone = prefs?.displayTimezone || 'America/Sao_Paulo';
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState('policies');
  const [snapshotSearch, setSnapshotSearch] = useState('');

  // S3 Config form
  const [provider, setProvider] = useState<BackupS3Provider>('r2');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('auto');
  const [bucket, setBucket] = useState('');
  const [prefix, setPrefix] = useState('vmcontrol-backups');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [forcePathStyle, setForcePathStyle] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [encPassphrase, setEncPassphrase] = useState('');
  const [hydratedS3, setHydratedS3] = useState(false);

  // New Policy Dialog
  const [policyOpen, setPolicyOpen] = useState(false);
  const [pName, setPName] = useState('');
  const [pSourceType, setPSourceType] = useState<BackupSourceType>('directory');
  const [pSourcePath, setPSourcePath] = useState('');
  const [pSchedule, setPSchedule] = useState<BackupSchedule>('daily');
  const [pHourUtc, setPHourUtc] = useState('3');
  const [pRetention, setPRetention] = useState('7');
  const [pEncrypt, setPEncrypt] = useState(false);
  const [pEnabled, setPEnabled] = useState(true);

  // Restore Dialog
  const [restoreTarget, setRestoreTarget] = useState<RemoteBackupObject | null>(null);
  const [restoreDir, setRestoreDir] = useState('');

  const overviewQuery = useQuery({
    queryKey: queryKeys.backups.overview,
    queryFn: backupsApi.getOverview,
    refetchInterval: 20_000,
  });

  const remoteQuery = useQuery({
    queryKey: queryKeys.backups.remote,
    queryFn: backupsApi.listRemote,
    enabled: Boolean(overviewQuery.data?.s3.configured),
  });

  useEffect(() => {
    const s3 = overviewQuery.data?.s3;
    if (s3 && !hydratedS3) {
      setProvider(s3.provider);
      setEndpoint(s3.endpoint);
      setRegion(s3.region || 'auto');
      setBucket(s3.bucket);
      setPrefix(s3.prefix || 'vmcontrol-backups');
      setForcePathStyle(s3.forcePathStyle);
      setEnabled(s3.enabled);
      setHydratedS3(true);
    }
  }, [overviewQuery.data?.s3, hydratedS3]);

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.backups.overview });
    void qc.invalidateQueries({ queryKey: queryKeys.backups.remote });
  };

  const saveS3Mutation = useMutation({
    mutationFn: () =>
      backupsApi.saveS3Config({
        enabled,
        provider,
        endpoint: endpoint.trim(),
        region: region.trim() || 'auto',
        bucket: bucket.trim(),
        prefix: prefix.trim() || 'vmcontrol-backups',
        accessKeyId: accessKeyId.trim() || undefined,
        secretAccessKey: secretAccessKey.trim() || undefined,
        forcePathStyle,
        encryptionPassphrase: encPassphrase ? encPassphrase : undefined,
      }),
    onSuccess: () => {
      toast.success('Configuração S3/R2 salva criptografada (AES-256-GCM).');
      setAccessKeyId('');
      setSecretAccessKey('');
      setEncPassphrase('');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar configuração S3.'),
  });

  const testS3Mutation = useMutation({
    mutationFn: backupsApi.testS3Connection,
    onSuccess: (res) => {
      toast.success(`${res.message} (${res.objectsFound} snapshot(s) listado(s)).`);
      void qc.invalidateQueries({ queryKey: queryKeys.backups.remote });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Falha na conexão S3.'),
  });

  const savePolicyMutation = useMutation({
    mutationFn: () => {
      const parsedHour = Number(pHourUtc);
      const parsedRetention = Number(pRetention);
      return backupsApi.savePolicy({
        name: pName.trim(),
        sourceType: pSourceType,
        sourcePath: pSourcePath.trim(),
        schedule: pSchedule,
        hourUtc: pHourUtc.trim() !== '' && Number.isFinite(parsedHour) ? parsedHour : 3,
        retentionCount: pRetention.trim() !== '' && Number.isFinite(parsedRetention) ? parsedRetention : 7,
        encrypt: pEncrypt,
        enabled: pEnabled,
      });
    },
    onSuccess: (saved) => {
      toast.success(`Política "${saved.name}" salva.`);
      setPolicyOpen(false);
      setPName('');
      setPSourcePath('');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar política.'),
  });

  const deletePolicyMutation = useMutation({
    mutationFn: backupsApi.deletePolicy,
    onSuccess: () => {
      toast.success('Política removida.');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover política.'),
  });

  const runPolicyMutation = useMutation({
    mutationFn: backupsApi.runPolicy,
    onSuccess: (run) => {
      toast.success(`Backup "${run.policyName}" enviado (${formatBytes(run.sizeBytes)}).`);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao executar backup.'),
  });

  const deleteRemoteMutation = useMutation({
    mutationFn: backupsApi.deleteRemote,
    onSuccess: () => {
      toast.success('Snapshot removido do bucket S3/R2.');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir snapshot.'),
  });

  const restoreMutation = useMutation({
    mutationFn: () =>
      backupsApi.restoreRemote({
        objectKey: restoreTarget!.key,
        targetRelativeDir: restoreDir.trim(),
      }),
    onSuccess: (res) => {
      toast.success(`Restauração concluída em ${res.restoredTo}.`);
      setRestoreTarget(null);
      setRestoreDir('');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao restaurar snapshot.'),
  });

  const handleDownloadRemote = async (key: string) => {
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    const baseName = key.split('/').pop() || 'backup.tar.gz';
    toast.info(`Baixando snapshot ${baseName}...`);
    try {
      await apiClient.downloadFile(backupsApi.downloadRemoteUrl(key), baseName);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao baixar snapshot.');
    }
  };

  const ov = overviewQuery.data;

  const runsPagination = usePagination(ov?.runs ?? [], { defaultPageSize: 15 });
  const filteredRemote = useMemo(() => {
    const q = snapshotSearch.trim().toLowerCase();
    return (remoteQuery.data ?? []).filter((obj) => !q || obj.key.toLowerCase().includes(q));
  }, [remoteQuery.data, snapshotSearch]);
  const remotePagination = usePagination(filteredRemote, {
    defaultPageSize: 20,
    resetKey: snapshotSearch,
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Central de Backups Off-Site (S3 / R2 / B2)"
        description="Snapshots agendados com cliente SigV4 nativo, criptografia opcional AES-256-GCM, retenção automática e restore 1-clique."
        actions={
          <div className="flex items-center gap-2">
            <Badge variant={ov?.s3.configured ? 'success' : 'warning'}>
              {ov?.s3.configured ? `${ov.s3.provider.toUpperCase()}: ${ov.s3.bucket}` : 'S3 não configurado'}
            </Badge>
            <Button size="sm" variant="outline" onClick={refreshAll} aria-label="Atualizar backups">
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="flex-wrap">
          <TabsTrigger value="policies" className="gap-1.5">
            <CloudUpload className="h-3.5 w-3.5" /> Políticas & Execuções ({ov?.policies.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="remote" className="gap-1.5">
            <ArchiveRestore className="h-3.5 w-3.5" /> Snapshots S3/R2 ({remoteQuery.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="config" className="gap-1.5">
            <KeyRound className="h-3.5 w-3.5" /> Configuração S3 & Criptografia
          </TabsTrigger>
        </TabsList>

        {/* POLÍTICAS E HISTÓRICO */}
        <TabsContent value="policies" className="space-y-4">
          {overviewQuery.isError ? (
            <QueryErrorCard
              error={overviewQuery.error}
              title="Falha ao carregar políticas de backup"
              onRetry={() => void overviewQuery.refetch()}
              isRetrying={overviewQuery.isFetching}
            />
          ) : (
            !overviewQuery.isLoading &&
            !ov?.s3.configured && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>Configure um bucket S3 / Cloudflare R2 / B2 antes de executar as políticas de backup.</span>
                </div>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setActiveTab('config')}>
                  <KeyRound className="h-3 w-3" /> Configurar S3
                </Button>
              </div>
            )
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Políticas de Backup ({ov?.policies.length ?? 0})</h2>
              <p className="text-xs text-muted-foreground">
                Agendamentos automáticos com retenção por contagem de cópias no bucket.
              </p>
            </div>
            <Button size="sm" onClick={() => setPolicyOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Nova Política (PIN)
            </Button>
          </div>

          {overviewQuery.isError ? (
            <QueryErrorCard
              error={overviewQuery.error}
              title="Erro ao carregar políticas de backup"
              onRetry={() => void overviewQuery.refetch()}
              isRetrying={overviewQuery.isFetching}
            />
          ) : overviewQuery.isLoading ? (
            <Skeleton className="h-44 w-full" />
          ) : !(ov?.policies ?? []).length ? (
            <Card>
              <CardContent className="py-10 text-center text-xs text-muted-foreground">
                Nenhuma política de backup cadastrada. Clique em &quot;Nova Política&quot; para agendar snapshots.
              </CardContent>
            </Card>
          ) : (
            <div className="grid items-start gap-3 md:grid-cols-2">
              {(ov?.policies ?? []).map((p) => (
                <Card key={p.id}>
                  <CardContent className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold">{p.name}</span>
                          {p.encrypt && (
                            <Badge variant="outline" className="gap-1 text-[10px]">
                              <Lock className="h-2.5 w-2.5" /> AES-256
                            </Badge>
                          )}
                          <Badge variant={p.enabled ? 'success' : 'secondary'}>
                            {p.enabled ? SCHEDULE_LABELS[p.schedule] : 'Desativada'}
                          </Badge>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                          {SOURCE_LABELS[p.sourceType]}
                          {p.sourcePath ? ` → /${p.sourcePath}` : ''} · Retenção: {p.retentionCount} cópias
                          {p.schedule !== 'manual' && ` · ${formatUtcHourInTimezone(p.hourUtc, displayTimezone)}`}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-xs"
                          disabled={runPolicyMutation.isPending || !ov?.s3.configured}
                          onClick={() => runPolicyMutation.mutate(p.id)}
                        >
                          <Play className="h-3 w-3 text-emerald-500" /> Executar
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-500"
                          disabled={deletePolicyMutation.isPending}
                          onClick={async () => {
                            if (await confirm({ title: 'Remover política de backup?', description: p.name })) {
                              deletePolicyMutation.mutate(p.id);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t pt-2 font-mono text-[11px] text-muted-foreground">
                      <span>
                        Último: {p.lastRunAt ? formatDateTime(p.lastRunAt) : 'Nunca executado'}
                      </span>
                      <Badge
                        variant={
                          p.lastStatus === 'success'
                            ? 'success'
                            : p.lastStatus === 'error'
                              ? 'destructive'
                              : 'secondary'
                        }
                        className="text-[10px]"
                      >
                        {p.lastStatus === 'success'
                          ? 'Sucesso'
                          : p.lastStatus === 'error'
                            ? 'Erro'
                            : p.lastStatus === 'running'
                              ? 'Rodando'
                              : 'Nunca'}
                      </Badge>
                    </div>
                    {p.lastError && <p className="font-mono text-[11px] text-rose-500">{p.lastError}</p>}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Histórico de Execuções ({ov?.runs.length ?? 0})</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {overviewQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={overviewQuery.error}
                    title="Erro ao carregar backups"
                    onRetry={() => void overviewQuery.refetch()}
                    isRetrying={overviewQuery.isFetching}
                  />
                </div>
              ) : !ov?.runs.length ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  Nenhuma execução registrada ainda.
                </p>
              ) : (
                <>
                  <div className="divide-y font-mono text-xs">
                    {runsPagination.pageItems.map((r) => (
                      <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            {r.status === 'success' ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                            )}
                            <strong>{r.policyName}</strong>
                            <span className="whitespace-nowrap text-muted-foreground">{formatBytes(r.sizeBytes)}</span>
                            {r.encrypted && <Badge variant="outline">AES-256</Badge>}
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground">
                            {r.objectKey ?? r.message}
                          </div>
                        </div>
                        <span className="text-[11px] text-muted-foreground">{formatDateTime(r.startedAt)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={runsPagination.page}
                      pageSize={runsPagination.pageSize}
                      total={runsPagination.total}
                      onPageChange={runsPagination.setPage}
                      onPageSizeChange={runsPagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* SNAPSHOTS REMOTOS */}
        <TabsContent value="remote">
          <Card>
            <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-sm">Snapshots no Bucket S3/R2</CardTitle>
                <CardDescription className="text-xs">
                  Baixe (com descriptografia automática se AES-256) ou restaure arquivos <code>.tar.gz</code> com
                  proteção anti-Zip-Slip.
                </CardDescription>
              </div>
              {ov?.s3.configured && (
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={snapshotSearch}
                    onChange={(e) => setSnapshotSearch(e.target.value)}
                    placeholder="Filtrar snapshots por chave..."
                    aria-label="Filtrar snapshots S3/R2"
                    className="h-8 pl-8 font-mono text-xs"
                  />
                </div>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {!ov?.s3.configured ? (
                <p className="py-10 text-center text-xs text-muted-foreground">
                  Configure primeiro o bucket S3/R2 na aba &quot;Configuração S3 &amp; Criptografia&quot;.
                </p>
              ) : remoteQuery.isError ? (
                <div className="p-4">
                  <QueryErrorCard
                    error={remoteQuery.error}
                    title="Erro ao listar snapshots S3/R2"
                    onRetry={() => void remoteQuery.refetch()}
                    isRetrying={remoteQuery.isFetching}
                  />
                </div>
              ) : remoteQuery.isLoading ? (
                <div className="p-5">
                  <Skeleton className="h-44 w-full" />
                </div>
              ) : !filteredRemote.length ? (
                <p className="py-10 text-center text-xs text-muted-foreground">
                  Nenhum snapshot encontrado no prefixo <code>{ov.s3.prefix}</code>.
                </p>
              ) : (
                <>
                  <div className="divide-y font-mono text-xs">
                    {remotePagination.pageItems.map((obj) => {
                      const restorable = /\.tar\.gz(\.enc)?$|\.tgz(\.enc)?$/i.test(obj.key);
                      return (
                        <div key={obj.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-semibold">{obj.key}</span>
                              {obj.encrypted && <Badge variant="outline">AES-256</Badge>}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {formatBytes(obj.sizeBytes)} ·{' '}
                              {obj.lastModified ? formatDateTime(obj.lastModified) : '—'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs"
                              onClick={() => void handleDownloadRemote(obj.key)}
                            >
                              <Download className="h-3 w-3" /> Baixar
                            </Button>
                            {restorable && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                onClick={() => {
                                  setRestoreTarget(obj);
                                  setRestoreDir('restaurados/backup');
                                }}
                              >
                                <RotateCcw className="h-3 w-3" /> Restaurar
                              </Button>
                            )}
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Excluir snapshot ${obj.key}`}
                              className="h-7 w-7 text-rose-500"
                              disabled={deleteRemoteMutation.isPending}
                              onClick={async () => {
                                if (
                                  await confirm({
                                    title: 'Excluir snapshot do bucket S3/R2?',
                                    description: obj.key,
                                    confirmLabel: 'Excluir Snapshot',
                                  })
                                ) {
                                  deleteRemoteMutation.mutate(obj.key);
                                }
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="px-4 pb-3">
                    <DataTablePagination
                      page={remotePagination.page}
                      pageSize={remotePagination.pageSize}
                      total={remotePagination.total}
                      onPageChange={remotePagination.setPage}
                      onPageSizeChange={remotePagination.setPageSize}
                    />
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* CONFIGURAÇÃO S3 / R2 */}
        <TabsContent value="config">
          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle className="text-sm">Cofre S3 / Cloudflare R2 / Backblaze B2 (AES-256-GCM)</CardTitle>
              <CardDescription className="text-xs">
                Todas as chaves de acesso e a senha opcional de criptografia são armazenadas criptografadas no banco
                e protegidas por PIN Sudo.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">Provedor</label>
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as BackupS3Provider)}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs"
                  >
                    <option value="r2">Cloudflare R2</option>
                    <option value="b2">Backblaze B2 (S3)</option>
                    <option value="s3">AWS S3 / Oracle Object Storage</option>
                    <option value="minio">MinIO Self-Hosted</option>
                    <option value="custom">Outro S3 Compatível</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">Região</label>
                  <Input
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="auto ou us-east-1"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Endpoint S3 (HTTPS)</label>
                <Input
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="https://<account_id>.r2.cloudflarestorage.com"
                  className="font-mono text-xs"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">Bucket</label>
                  <Input
                    value={bucket}
                    onChange={(e) => setBucket(e.target.value)}
                    placeholder="meus-backups-vm"
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">Prefixo (pasta no bucket)</label>
                  <Input
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    placeholder="vmcontrol-backups"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Access Key ID{' '}
                    {ov?.s3.accessKeyIdPreview ? `(atual: ${ov.s3.accessKeyIdPreview} — deixe vazio para manter)` : ''}
                  </label>
                  <Input
                    value={accessKeyId}
                    onChange={(e) => setAccessKeyId(e.target.value)}
                    placeholder={ov?.s3.configured ? 'Deixe vazio para manter a chave atual' : 'Access Key ID'}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-medium text-muted-foreground">
                    Secret Access Key {ov?.s3.hasSecretKey ? '(deixe vazio para manter)' : ''}
                  </label>
                  <Input
                    type="password"
                    value={secretAccessKey}
                    onChange={(e) => setSecretAccessKey(e.target.value)}
                    placeholder="••••••••"
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">
                  Senha de Criptografia de Backups (AES-256-GCM, opcional){' '}
                  {ov?.s3.hasEncryptionPassphrase ? '— já configurada' : ''}
                </label>
                <Input
                  type="password"
                  value={encPassphrase}
                  onChange={(e) => setEncPassphrase(e.target.value)}
                  placeholder="Deixe vazio para manter ou não criptografar"
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <span className="flex items-center gap-1.5">
                  Usar Path-Style URL (recomendado para R2, B2 e MinIO)
                  <InfoTip text="Coloca o nome do bucket no caminho da URL (endpoint/bucket) em vez de subdomínio (bucket.endpoint). Necessário na maioria dos buckets R2, B2 e MinIO." />
                </span>
                <Switch checked={forcePathStyle} onCheckedChange={setForcePathStyle} />
              </div>

              <div className="flex items-center justify-between rounded-md border px-3 py-2">
                <span>Ativar agendamentos automáticos de backup</span>
                <Switch checked={enabled} onCheckedChange={setEnabled} />
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  size="sm"
                  disabled={
                    !endpoint.trim() ||
                    !bucket.trim() ||
                    (!accessKeyId.trim() && !ov?.s3.configured) ||
                    saveS3Mutation.isPending
                  }
                  onClick={() => saveS3Mutation.mutate()}
                >
                  <Save className="h-3.5 w-3.5" /> Salvar Configuração (PIN)
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!ov?.s3.configured || testS3Mutation.isPending}
                  onClick={() => testS3Mutation.mutate()}
                >
                  {testS3Mutation.isPending ? 'Testando...' : 'Testar Conexão S3 (PIN)'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Dialog Nova Política */}
      <Dialog open={policyOpen} onOpenChange={setPolicyOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm">Nova Política de Backup Off-Site</DialogTitle>
            <DialogDescription className="text-xs">
              Defina o que será salvo, periodicidade e quantas versões manter no bucket.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Nome da Política</label>
              <Input
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                placeholder="ex: Backup Diário Minecraft"
                className="text-xs"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Origem</label>
                <select
                  value={pSourceType}
                  onChange={(e) => setPSourceType(e.target.value as BackupSourceType)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="directory">Diretório em /aplicacoes</option>
                  <option value="k3s-sqlite">Cluster K3s Datastore (SQLite)</option>
                  <option value="minecraft-world">Servidor Minecraft</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Agendamento</label>
                <select
                  value={pSchedule}
                  onChange={(e) => setPSchedule(e.target.value as BackupSchedule)}
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="daily">Diário</option>
                  <option value="every6h">A cada 6 horas</option>
                  <option value="weekly">Semanal (Domingo)</option>
                  <option value="manual">Somente manual</option>
                </select>
              </div>
            </div>
            {pSourceType === 'directory' && (
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Pasta relativa dentro de /aplicacoes</label>
                <Input
                  value={pSourcePath}
                  onChange={(e) => setPSourcePath(e.target.value)}
                  placeholder="ex: docker-stacks/n8n"
                  className="font-mono text-xs"
                />
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Horário UTC (0–23)</label>
                <Input
                  type="number"
                  min={0}
                  max={23}
                  value={pHourUtc}
                  onChange={(e) => setPHourUtc(e.target.value)}
                  className="font-mono text-xs"
                />
                <p className="font-mono text-[10px] text-muted-foreground">
                  {formatUtcHourInTimezone(Number(pHourUtc), displayTimezone)}
                </p>
              </div>
              <div className="space-y-1">
                <label className="font-medium text-muted-foreground">Retenção (cópias)</label>
                <Input
                  type="number"
                  min={1}
                  max={90}
                  value={pRetention}
                  onChange={(e) => setPRetention(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <span className="flex items-center gap-1.5">
                Criptografar artefato (AES-256-GCM) antes do upload
                <InfoTip text="Criptografa o arquivo .tar.gz na própria VM usando a senha configurada no cofre S3 antes de enviá-lo para a nuvem." />
              </span>
              <Switch checked={pEncrypt} onCheckedChange={setPEncrypt} />
            </div>
            <div className="flex items-center justify-between rounded-md border px-3 py-2">
              <span>Política ativa</span>
              <Switch checked={pEnabled} onCheckedChange={setPEnabled} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPolicyOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={
                !pName.trim() ||
                (pSourceType === 'directory' && !pSourcePath.trim()) ||
                savePolicyMutation.isPending
              }
              onClick={() => savePolicyMutation.mutate()}
            >
              Salvar Política (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Restore 1-Clique */}
      <Dialog open={Boolean(restoreTarget)} onOpenChange={(o) => !o && setRestoreTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">Restaurar Snapshot S3/R2 (PIN)</DialogTitle>
            <DialogDescription className="break-all font-mono text-xs">
              {restoreTarget?.key}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            <label className="font-medium text-muted-foreground">
              Diretório de destino relativo em /aplicacoes
            </label>
            <Input
              value={restoreDir}
              onChange={(e) => setRestoreDir(e.target.value)}
              placeholder="restaurados/meu-backup"
              className="font-mono text-xs"
            />
            <p className="text-[11px] text-muted-foreground">
              O arquivo será validado contra Zip-Slip e symlinks maliciosos antes da extração.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreTarget(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!restoreDir.trim() || restoreMutation.isPending}
              onClick={() => restoreMutation.mutate()}
            >
              {restoreMutation.isPending ? 'Restaurando...' : 'Restaurar Agora (PIN)'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
