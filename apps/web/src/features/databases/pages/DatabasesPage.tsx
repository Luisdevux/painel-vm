import { lazy, Suspense, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CloudUpload,
  Database,
  Download,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type { DatabaseInstance } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useSudo } from '@/app/providers/SudoProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { ApiClientError, apiClient } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatUptime } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { databasesApi } from '../api/databases.api';
import { DatabaseExplorerPanel } from '../components/DatabaseExplorerPanel';

const DatabaseModelPanel = lazy(() => import('../components/DatabaseModelPanel'));

export function DatabasesPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const confirm = useConfirm();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [s3BusyKey, setS3BusyKey] = useState<string | null>(null);
  const [restoreInstance, setRestoreInstance] = useState<DatabaseInstance | null>(null);
  const [restoreDbName, setRestoreDbName] = useState('');
  const [restoreFile, setRestoreFile] = useState<File | null>(null);

  const instancesQuery = useQuery({
    queryKey: queryKeys.databases.instances,
    queryFn: databasesApi.listInstances,
    refetchInterval: 20_000,
  });

  const inspectQuery = useQuery({
    queryKey: selectedId ? queryKeys.databases.inspect(selectedId) : ['databases', 'inspect', 'none'],
    queryFn: () => databasesApi.inspectInstance(selectedId!),
    enabled: Boolean(selectedId),
  });

  const s3DumpMutation = useMutation({
    mutationFn: ({ id, db }: { id: string; db?: string }) => {
      setS3BusyKey(`${id}:${db ?? '*'}`);
      return databasesApi.backupToS3(id, db);
    },
    onSuccess: (res) => {
      toast.success(`Dump enviado ao S3/R2: ${res.objectKey} (${formatBytes(res.sizeBytes)})`);
      void qc.invalidateQueries({ queryKey: queryKeys.backups.overview });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao enviar dump para S3.'),
    onSettled: () => setS3BusyKey(null),
  });

  const restoreMutation = useMutation({
    mutationFn: () => databasesApi.restoreDump(restoreInstance!.id, restoreFile!, restoreDbName.trim() || undefined),
    onSuccess: (res) => {
      toast.success(res.message);
      setRestoreInstance(null);
      setRestoreFile(null);
      setRestoreDbName('');
      if (selectedId) {
        void qc.invalidateQueries({ queryKey: queryKeys.databases.inspect(selectedId) });
      }
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Falha na restauração do dump.'),
  });

  const handleDownloadDump = async (inst: DatabaseInstance, dbName?: string) => {
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    const fallbackExt = inst.engine === 'mongodb' ? 'archive.gz' : inst.engine === 'postgres' ? 'dump' : 'rdb';
    const fallbackName = `${inst.name}${dbName ? `-${dbName}` : ''}.${fallbackExt}`;
    toast.info(`Gerando dump de ${inst.name}${dbName ? ` (${dbName})` : ''}...`);
    try {
      await apiClient.downloadFile(databasesApi.dumpUrl(inst.id, dbName), fallbackName);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao baixar dump do banco.');
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Bancos de Dados (Explorer & Dump/Restore)"
        description="Auto-descoberta de MongoDB, PostgreSQL e Redis rodando no K3s e Docker — inspeção, dump direto, envio para S3/R2 e restore sem túnel SSH."
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => void qc.invalidateQueries({ queryKey: queryKeys.databases.instances })}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Redescobrir
          </Button>
        }
      />

      {instancesQuery.isError ? (
        <QueryErrorCard
          error={instancesQuery.error}
          title="Erro ao descobrir bancos de dados"
          onRetry={() => void instancesQuery.refetch()}
          isRetrying={instancesQuery.isFetching}
        />
      ) : instancesQuery.isLoading ? (
        <Skeleton className="h-44 w-full" />
      ) : !instancesQuery.data?.length ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-14 text-sm text-muted-foreground">
            <Database className="h-7 w-7 opacity-40" />
            <p>Nenhuma instância MongoDB, PostgreSQL ou Redis detectada no K3s ou Docker.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)]">
          {/* Lista de Instâncias */}
          <div className="space-y-2.5">
            {instancesQuery.data.map((inst) => (
              <Card
                key={inst.id}
                className={selectedId === inst.id ? 'border-primary ring-1 ring-primary/30' : ''}
              >
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="font-mono text-[10px] uppercase">
                          {inst.engine}
                        </Badge>
                        <Badge variant="secondary" className="font-mono text-[10px] uppercase">
                          {inst.source}
                        </Badge>
                        <Badge variant={inst.ready ? 'success' : 'warning'}>{inst.status}</Badge>
                      </div>
                      <div className="mt-1.5 truncate font-mono text-sm font-semibold">{inst.name}</div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground">{inst.image}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant={selectedId === inst.id ? 'default' : 'outline'}
                      className="h-7 px-2 text-xs"
                      disabled={!inst.ready}
                      onClick={() => setSelectedId(inst.id)}
                    >
                      <Search className="h-3 w-3" /> Inspecionar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={!inst.ready}
                      onClick={() => void handleDownloadDump(inst)}
                    >
                      <Download className="h-3 w-3" /> Dump (PIN)
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={!inst.ready || s3BusyKey === `${inst.id}:*`}
                      onClick={() => s3DumpMutation.mutate({ id: inst.id })}
                    >
                      <CloudUpload className="h-3 w-3" />{' '}
                      {s3BusyKey === `${inst.id}:*` ? 'Enviando...' : 'Enviar S3'}
                    </Button>
                    {inst.engine !== 'redis' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        disabled={!inst.ready}
                        onClick={() => {
                          setRestoreInstance(inst);
                          setRestoreDbName('');
                          setRestoreFile(null);
                        }}
                      >
                        <Upload className="h-3 w-3" /> Restaurar
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Painel de Inspeção */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Database className="h-4 w-4 text-primary" />
                {inspectQuery.data ? `Inspeção: ${inspectQuery.data.instance.name}` : 'Detalhes da Instância'}
              </CardTitle>
              <CardDescription className="text-xs">
                Consultado diretamente via Exec seguro (sem expor portas externas nem SSH).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!selectedId ? (
                <p className="py-12 text-center text-xs text-muted-foreground">
                  Selecione uma instância ao lado e clique em &quot;Inspecionar&quot;.
                </p>
              ) : inspectQuery.isLoading ? (
                <Skeleton className="h-52 w-full" />
              ) : inspectQuery.isError ? (
                <QueryErrorCard
                  error={inspectQuery.error}
                  title="Falha ao inspecionar instância"
                  onRetry={() => void inspectQuery.refetch()}
                  isRetrying={inspectQuery.isFetching}
                />
              ) : inspectQuery.data ? (
                <Tabs key={selectedId} defaultValue="summary" className="space-y-4">
                  <TabsList className="flex-wrap">
                    <TabsTrigger value="summary">Resumo & Dump</TabsTrigger>
                    <TabsTrigger value="explorer">Explorar Dados (Read-Only)</TabsTrigger>
                    {inspectQuery.data.instance.engine !== 'redis' && (
                      <TabsTrigger value="model">Visualização (ER)</TabsTrigger>
                    )}
                  </TabsList>

                  <TabsContent value="summary" className="space-y-4">
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-lg border bg-muted/30 p-2.5 font-mono text-xs">
                      <div className="text-[10px] text-muted-foreground">Versão</div>
                      <div className="mt-0.5 font-semibold">{inspectQuery.data.version ?? '—'}</div>
                    </div>
                    <div className="rounded-lg border bg-muted/30 p-2.5 font-mono text-xs">
                      <div className="text-[10px] text-muted-foreground">Tamanho Total</div>
                      <div className="mt-0.5 font-semibold">
                        {inspectQuery.data.totalSizeBytes !== null
                          ? formatBytes(inspectQuery.data.totalSizeBytes)
                          : '—'}
                      </div>
                    </div>
                    <div className="rounded-lg border bg-muted/30 p-2.5 font-mono text-xs">
                      <div className="text-[10px] text-muted-foreground">Conexões</div>
                      <div className="mt-0.5 font-semibold">{inspectQuery.data.connections ?? '—'}</div>
                    </div>
                    <div className="rounded-lg border bg-muted/30 p-2.5 font-mono text-xs">
                      <div className="text-[10px] text-muted-foreground">Uptime</div>
                      <div className="mt-0.5 font-semibold">
                        {inspectQuery.data.uptimeSeconds !== null
                          ? formatUptime(inspectQuery.data.uptimeSeconds)
                          : '—'}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-mono text-xs font-semibold text-muted-foreground">
                      Bancos / Keyspaces ({inspectQuery.data.databases.length})
                    </div>
                    {inspectQuery.data.databases.length === 0 ? (
                      <p className="rounded-lg border py-6 text-center text-xs text-muted-foreground">
                        Nenhum banco ou keyspace encontrado nesta instância.
                      </p>
                    ) : (
                      <div className="divide-y rounded-lg border font-mono text-xs">
                        {inspectQuery.data.databases.map((db) => {
                          const dbBusy = s3BusyKey === `${inspectQuery.data.instance.id}:${db.name}`;
                          return (
                            <div key={db.name} className="flex items-center justify-between gap-2 px-3 py-2">
                              <div>
                                <strong>{db.name}</strong>
                                <span className="ml-2 text-[11px] text-muted-foreground">
                                  {db.sizeBytes !== null ? formatBytes(db.sizeBytes) : ''}
                                  {db.collectionsOrTables !== null
                                    ? ` · ${db.collectionsOrTables} ${
                                        inspectQuery.data.instance.engine === 'redis'
                                          ? 'chaves'
                                          : inspectQuery.data.instance.engine === 'postgres'
                                            ? 'tabelas'
                                            : 'coleções'
                                      }`
                                    : ''}
                                </span>
                              </div>
                              {inspectQuery.data.instance.engine !== 'redis' && (
                                <div className="flex items-center gap-1">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-2 text-[11px]"
                                    onClick={() => void handleDownloadDump(inspectQuery.data.instance, db.name)}
                                  >
                                    <Download className="h-3 w-3" /> Dump
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-2 text-[11px]"
                                    disabled={dbBusy}
                                    onClick={() =>
                                      s3DumpMutation.mutate({
                                        id: inspectQuery.data.instance.id,
                                        db: db.name,
                                      })
                                    }
                                  >
                                    <CloudUpload className="h-3 w-3" /> {dbBusy ? '...' : 'S3'}
                                  </Button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  </TabsContent>

                  <TabsContent value="explorer">
                    <DatabaseExplorerPanel inspect={inspectQuery.data} />
                  </TabsContent>

                  {inspectQuery.data.instance.engine !== 'redis' && (
                    <TabsContent value="model">
                      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
                        <DatabaseModelPanel inspect={inspectQuery.data} />
                      </Suspense>
                    </TabsContent>
                  )}
                </Tabs>
              ) : null}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Dialog Restore Dump */}
      <Dialog open={Boolean(restoreInstance)} onOpenChange={(o) => !o && setRestoreInstance(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">Restaurar Dump — {restoreInstance?.name}</DialogTitle>
            <DialogDescription className="text-xs">
              {restoreInstance?.engine === 'mongodb'
                ? 'Envie um arquivo .archive.gz gerado pelo mongodump (executa mongorestore --drop).'
                : 'Envie um arquivo .dump gerado pelo pg_dump -Fc (executa pg_restore --clean).'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">
                Banco de destino {restoreInstance?.engine === 'mongodb' ? '(opcional — vazio restaura todos)' : ''}
              </label>
              <Input
                value={restoreDbName}
                onChange={(e) => setRestoreDbName(e.target.value)}
                placeholder={restoreInstance?.engine === 'postgres' ? 'postgres' : 'opcional'}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-medium text-muted-foreground">Arquivo de Dump</label>
              <input
                ref={fileInputRef}
                type="file"
                onChange={(e) => setRestoreFile(e.target.files?.[0] ?? null)}
                className="block w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreInstance(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={!restoreFile || restoreMutation.isPending}
              onClick={async () => {
                if (
                  await confirm({
                    title: `Restaurar dump em "${restoreInstance?.name}"?`,
                    description: 'ATENÇÃO: restaurar o dump sobrescreverá dados existentes nesta instância.',
                    confirmLabel: 'Restaurar Agora',
                  })
                ) {
                  restoreMutation.mutate();
                }
              }}
            >
              {restoreMutation.isPending ? 'Restaurando...' : 'Confirmar Restore (PIN)'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
