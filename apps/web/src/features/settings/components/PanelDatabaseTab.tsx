import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightLeft,
  CheckCircle2,
  Database,
  Download,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  PanelDatabaseImportBody,
  PanelDatabaseMigrateResult,
  PanelDatabaseTestResult,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { overviewApi } from '@/features/overview/api/overview.api';

export function PanelDatabaseTab({ isOwner }: { isOwner: boolean }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [targetUri, setTargetUri] = useState('');
  const [showUri, setShowUri] = useState(false);
  const [testResult, setTestResult] = useState<PanelDatabaseTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [selectedCollections, setSelectedCollections] = useState<Record<string, boolean>>({});
  const [migrateMode, setMigrateMode] = useState<'upsert' | 'replace'>('upsert');
  const [importMode, setImportMode] = useState<'upsert' | 'replace'>('upsert');
  const [switchAfterMigrate, setSwitchAfterMigrate] = useState(true);
  const [migrateReport, setMigrateReport] = useState<PanelDatabaseMigrateResult | null>(null);
  const [exportIncludeMetrics, setExportIncludeMetrics] = useState(false);

  const statusQuery = useQuery({
    queryKey: queryKeys.system.database,
    queryFn: overviewApi.getPanelDatabaseStatus,
    staleTime: 10_000,
  });

  const invalidateAll = () => {
    void qc.invalidateQueries();
  };

  const testMutation = useMutation({
    mutationFn: () => overviewApi.testPanelDatabaseUri(targetUri.trim()),
    onSuccess: (res) => {
      setTestResult(res);
      setTestError(null);
      toast.success(`Conexão validada em "${res.database}" (${res.latencyMs} ms)!`);
    },
    onError: (err) => {
      setTestResult(null);
      const msg = err instanceof ApiClientError ? err.message : 'Falha ao testar URI MongoDB.';
      setTestError(msg);
      toast.error(msg);
    },
  });

  const switchMutation = useMutation({
    mutationFn: () => overviewApi.switchPanelDatabaseUri(targetUri.trim()),
    onSuccess: (updated) => {
      toast.success(`Painel reconectado ao MongoDB "${updated.database ?? 'destino'}"!`);
      setTargetUri('');
      setTestResult(null);
      setTestError(null);
      invalidateAll();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao trocar conexão MongoDB.'),
  });

  const resetEnvMutation = useMutation({
    mutationFn: overviewApi.resetPanelDatabaseEnv,
    onSuccess: (updated) => {
      toast.success(`Conexão restaurada para a URI padrão do .env (${updated.database ?? 'MongoDB'}).`);
      invalidateAll();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao restaurar URI do .env.'),
  });

  const migrateMutation = useMutation({
    mutationFn: () => {
      const cols = statusQuery.data?.collections ?? [];
      const chosen = cols
        .filter((c) => (c.name in selectedCollections ? selectedCollections[c.name] : !c.isMetrics))
        .map((c) => c.name);
      return overviewApi.migratePanelDatabase({
        targetUri: targetUri.trim(),
        collections: chosen,
        includeMetrics: chosen.includes('host_metrics'),
        mode: migrateMode,
        switchActive: switchAfterMigrate,
      });
    },
    onSuccess: (res) => {
      setMigrateReport(res);
      setTestError(null);
      toast.success(
        `Migração concluída: ${res.totalCopied} documento(s) copiado(s)${res.switched ? ' e conexão ativa trocada!' : '.'}`,
      );
      if (res.switched) {
        setTargetUri('');
        setTestResult(null);
      }
      invalidateAll();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro durante a migração.'),
  });

  const importMutation = useMutation({
    mutationFn: (body: PanelDatabaseImportBody) => overviewApi.importPanelDatabase(body),
    onSuccess: (res) => {
      toast.success(`Snapshot importado: ${res.totalImported} documento(s) restaurado(s).`);
      invalidateAll();
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao importar snapshot JSON.'),
  });

  const handleExportSnapshot = async () => {
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    try {
      const url = overviewApi.exportPanelDatabaseUrl(exportIncludeMetrics);
      const stamp = new Date().toISOString().slice(0, 10);
      await apiClient.downloadFile(url, `vmcontrol-db-snapshot-${stamp}.json`);
      toast.success('Snapshot JSON exportado com sucesso!');
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao exportar snapshot JSON.');
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as PanelDatabaseImportBody['snapshot'];
      if (parsed?.format !== 'vmcontrol-mongo-snapshot-v1' || !parsed.collections) {
        toast.error('Arquivo inválido. Selecione um snapshot JSON exportado pelo VM Control.');
        return;
      }
      const collCount = Object.keys(parsed.collections).length;
      if (
        !(await confirm(
          `Importar snapshot (${collCount} coleções) no MongoDB atual em modo "${importMode === 'replace' ? 'Substituir (limpa coleções antes)' : 'Mesclar (Upsert)'}"?`,
        ))
      ) {
        return;
      }
      importMutation.mutate({ mode: importMode, snapshot: parsed });
    } catch {
      toast.error('Não foi possível ler o arquivo JSON do snapshot.');
    }
  };

  const db = statusQuery.data;

  const isCollectionChecked = (name: string, isMetrics: boolean) =>
    name in selectedCollections ? Boolean(selectedCollections[name]) : !isMetrics;

  const selectedCollectionsCount = (db?.collections ?? []).filter((c) =>
    isCollectionChecked(c.name, c.isMetrics),
  ).length;

  return (
    <div className="space-y-4">
      {!isOwner && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-700 dark:text-amber-300">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Apenas o <strong>Proprietário (Owner)</strong> pode alterar a conexão MongoDB ou migrar dados do painel.
          </span>
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-12">
        {/* Card 1: Status & Coleções Atuais */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Database className="h-4 w-4 shrink-0 text-primary" />
                  MongoDB do Painel
                </CardTitle>
                <CardDescription className="text-xs">
                  Banco onde o painel guarda PINs, auditoria, alertas, cofre e telemetria.
                </CardDescription>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                aria-label="Atualizar status do banco"
                onClick={() => void statusQuery.refetch()}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${statusQuery.isFetching ? 'animate-spin' : ''}`} />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 text-xs">
            {statusQuery.isError ? (
              <QueryErrorCard
                error={statusQuery.error}
                title="Erro ao consultar status do MongoDB"
                onRetry={() => void statusQuery.refetch()}
                isRetrying={statusQuery.isFetching}
              />
            ) : statusQuery.isLoading || !db ? (
              <Skeleton className="h-56 w-full" />
            ) : (
              <>
                <div className="space-y-2 rounded-lg border bg-muted/25 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground">Status</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={
                          db.status === 'connected'
                            ? 'success'
                            : db.status === 'connecting'
                              ? 'warning'
                              : 'destructive'
                        }
                      >
                        {db.status === 'connected'
                          ? 'Conectado'
                          : db.status === 'connecting'
                            ? 'Conectando'
                            : db.status === 'disabled'
                              ? 'Desativado'
                              : 'Desconectado'}
                      </Badge>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {db.source === 'panel-override'
                          ? 'URI do Painel (AES-256)'
                          : db.source === 'env'
                            ? 'URI do .env'
                            : 'Fallback Local 0600'}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground">Database</span>
                    <span className="font-mono font-semibold">{db.database ?? '—'}</span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground">Versão / Latência</span>
                    <span className="font-mono tabular-nums">
                      {db.mongoVersion ? `v${db.mongoVersion}` : '—'}
                      {db.latencyMs !== null ? ` · ${db.latencyMs} ms` : ''}
                    </span>
                  </div>
                  {db.maskedUri && (
                    <div className="space-y-0.5 border-t pt-2">
                      <div className="text-[11px] text-muted-foreground">URI Ativa (mascarada)</div>
                      <code className="block break-all font-mono text-[11px]">{db.maskedUri}</code>
                    </div>
                  )}
                  {db.lastError && (
                    <div className="rounded border border-rose-500/30 bg-rose-500/10 p-2 font-mono text-[11px] text-rose-400">
                      {db.lastError}
                    </div>
                  )}
                </div>

                {/* Coleções do Painel */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">Coleções do Painel ({db.collections.length})</span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {db.totalDocuments.toLocaleString('pt-BR')} docs
                      {db.totalSizeBytes > 0 ? ` · ${formatBytes(db.totalSizeBytes)}` : ''}
                    </span>
                  </div>
                  <div className="divide-y rounded-lg border">
                    {db.collections.map((c) => (
                      <div
                        key={c.name}
                        className="flex items-center justify-between gap-2 px-3 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-mono text-[11px] font-semibold">{c.name}</div>
                          <div className="truncate text-[10px] text-muted-foreground">{c.label}</div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                          <span className="font-semibold">{c.count.toLocaleString('pt-BR')}</span>
                          {c.sizeBytes > 0 && (
                            <span className="ml-1.5 text-muted-foreground">
                              ({formatBytes(c.sizeBytes)})
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Snapshot Portátil & Reset .env */}
                {isOwner && (
                  <div className="space-y-2.5 rounded-lg border bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">Snapshot JSON Portátil</span>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Switch
                          checked={exportIncludeMetrics}
                          onCheckedChange={setExportIncludeMetrics}
                        />
                        Incluir telemetria
                      </label>
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="db-snapshot-import-mode" className="text-[11px] text-muted-foreground">
                        Modo ao importar snapshot JSON
                      </label>
                      <select
                        id="db-snapshot-import-mode"
                        value={importMode}
                        onChange={(e) => setImportMode(e.target.value as 'upsert' | 'replace')}
                        className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="upsert">Mesclar / Upsert (seguro, mantém registros extras)</option>
                        <option value="replace">Substituir coleções presentes no snapshot</option>
                      </select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={db.status !== 'connected'}
                        onClick={() => void handleExportSnapshot()}
                      >
                        <Download className="h-3.5 w-3.5" /> Exportar JSON (PIN)
                      </Button>
                      <input
                        ref={importInputRef}
                        type="file"
                        accept=".json,application/json"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            void handleImportFile(file);
                            e.target.value = '';
                          }
                        }}
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={db.status !== 'connected' || importMutation.isPending}
                        onClick={() => importInputRef.current?.click()}
                      >
                        {importMutation.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Upload className="h-3.5 w-3.5" />
                        )}
                        Importar JSON (PIN)
                      </Button>
                      {db.source === 'panel-override' && db.hasEnvFallback && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={resetEnvMutation.isPending}
                          onClick={async () => {
                            if (
                              await confirm(
                                'Voltar a usar a MONGODB_URI configurada no arquivo .env do serviço?',
                              )
                            ) {
                              resetEnvMutation.mutate();
                            }
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Voltar p/ .env
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        {/* Card 2: Trocar URI & Migrar Dados para Outro MongoDB */}
        <Card className="lg:col-span-7">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ArrowRightLeft className="h-4 w-4 text-primary" />
              Trocar Conexão ou Migrar para Outro MongoDB
            </CardTitle>
            <CardDescription className="text-xs">
              Conecte qualquer MongoDB (outro Atlas, container local K3s/Docker ou outro database), copie os dados em lotes e troque a quente sem SSH.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <label className="font-medium">Nova URI de Destino (MongoDB / MongoDB Atlas)</label>
              <div className="relative">
                <Input
                  type={showUri ? 'text' : 'password'}
                  value={targetUri}
                  disabled={!isOwner}
                  onChange={(e) => {
                    setTargetUri(e.target.value);
                    setTestResult(null);
                    setTestError(null);
                  }}
                  placeholder="mongodb+srv://usuario:senha@cluster.mongodb.net/vmcontrol ou mongodb://host:27017/vmcontrol"
                  autoComplete="off"
                  className="pr-9 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowUri((v) => !v)}
                  className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                  aria-label={showUri ? 'Ocultar URI' : 'Mostrar URI'}
                >
                  {showUri ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                A nova URI é salva criptografada (AES-256-GCM) no cofre local <code>0600</code> e prevalece sobre o <code>.env</code> automaticamente em futuros reinícios.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!isOwner || !targetUri.trim() || testMutation.isPending}
                onClick={() => testMutation.mutate()}
              >
                {testMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <PlugZap className="h-3.5 w-3.5" />
                )}
                1. Testar Conexão Isolada (PIN)
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={!isOwner || !targetUri.trim() || switchMutation.isPending}
                onClick={async () => {
                  if (
                    await confirm(
                      'Trocar a conexão ativa do painel para esta URI SEM copiar os dados atuais? (Use esta opção se o banco destino já possuir dados ou quiser começar limpo.)',
                    )
                  ) {
                    switchMutation.mutate();
                  }
                }}
              >
                {switchMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                Apenas Trocar Conexão (Sem Migrar)
              </Button>
            </div>

            {testResult && (
              <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-700 dark:text-emerald-300">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Conexão OK: {testResult.database} ({testResult.mongoVersion ? `MongoDB v${testResult.mongoVersion}` : 'MongoDB'} · {testResult.latencyMs} ms)
                  </span>
                </div>
                <div className="font-mono text-[11px] opacity-90">{testResult.maskedUri}</div>
                {testResult.existingCollections.length > 0 ? (
                  <div className="flex flex-wrap gap-1 pt-1">
                    <span className="text-[11px] opacity-80">Coleções já existentes no destino:</span>
                    {testResult.existingCollections.map((ec) => (
                      <Badge key={ec.name} variant="secondary" className="font-mono text-[10px]">
                        {ec.name} ({ec.count})
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] opacity-85">Banco de destino limpo (pronto para receber a migração).</div>
                )}
              </div>
            )}

            {testError && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-700 dark:text-rose-300">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="break-words">{testError}</span>
              </div>
            )}

            {/* Opções de Migração */}
            <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5">
              <div>
                <div className="font-semibold">2. Migração de Dados para o Novo MongoDB</div>
                <p className="text-[11px] text-muted-foreground">
                  Selecione quais coleções copiar do banco atual para o destino (telemetria histórica fica desmarcada por padrão por ser maior).
                </p>
              </div>

              <div className="grid gap-1.5 sm:grid-cols-2">
                {(db?.collections ?? []).map((col) => (
                  <label
                    key={col.name}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded border bg-card/70 px-2.5 py-1.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isCollectionChecked(col.name, col.isMetrics)}
                        disabled={!isOwner}
                        onChange={(e) =>
                          setSelectedCollections((prev) => ({
                            ...prev,
                            [col.name]: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 shrink-0 accent-primary dark:[color-scheme:dark]"
                      />
                      <span className="truncate font-mono text-[11px]">{col.name}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {col.count}
                    </span>
                  </label>
                ))}
              </div>

              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">
                    Modo de Gravação no Destino
                  </label>
                  <select
                    value={migrateMode}
                    disabled={!isOwner}
                    onChange={(e) => setMigrateMode(e.target.value as 'upsert' | 'replace')}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  >
                    <option value="upsert">Mesclar / Upsert (seguro, mantém extras)</option>
                    <option value="replace">Substituir coleções selecionadas no destino</option>
                  </select>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-card/70 px-3 py-2">
                  <div>
                    <div className="font-medium">Trocar conexão após migrar</div>
                    <div className="text-[10px] text-muted-foreground">Hot-swap automático com rollback</div>
                  </div>
                  <Switch
                    checked={switchAfterMigrate}
                    disabled={!isOwner}
                    onCheckedChange={setSwitchAfterMigrate}
                  />
                </label>
              </div>

              <Button
                size="sm"
                disabled={
                  !isOwner ||
                  !targetUri.trim() ||
                  db?.status !== 'connected' ||
                  selectedCollectionsCount === 0 ||
                  migrateMutation.isPending
                }
                onClick={async () => {
                  if (
                    await confirm(
                      `Copiar as coleções selecionadas para o novo MongoDB${switchAfterMigrate ? ' e trocar o painel para usar o novo banco automaticamente' : ''}?`,
                    )
                  ) {
                    migrateMutation.mutate();
                  }
                }}
              >
                {migrateMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                )}
                {switchAfterMigrate
                  ? 'Migrar Dados & Trocar Banco (PIN)'
                  : 'Apenas Copiar Dados para Destino (PIN)'}
              </Button>
            </div>

            {migrateReport && (
              <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-emerald-600 dark:text-emerald-400">
                  <span>
                    Migração finalizada: {migrateReport.totalCopied} documento(s) em{' '}
                    {(migrateReport.durationMs / 1000).toFixed(1)}s
                  </span>
                  {migrateReport.switched && <Badge variant="success">Conexão Ativa Trocada</Badge>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {migrateReport.migrated.map((m) => (
                    <Badge key={m.name} variant="outline" className="font-mono text-[10px]">
                      {m.name}: {m.copied}/{m.sourceCount}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-lg border bg-muted/20 p-3 text-[11px] leading-relaxed text-muted-foreground">
              <strong className="text-foreground">Proteção contra perda de acesso:</strong> se a reconexão ao novo MongoDB falhar no hot-swap, o painel volta automaticamente para o banco anterior. PINs, e-mails autorizados e o cofre AES-256-GCM também permanecem sincronizados no arquivo local protegido (<code>0600</code>).
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
