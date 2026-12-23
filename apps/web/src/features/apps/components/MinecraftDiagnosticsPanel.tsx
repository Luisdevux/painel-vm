import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Cpu,
  FileWarning,
  Globe,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type { MinecraftCrashReportDetail } from '@vmcontrol/shared';
import { useSudo } from '@/app/providers/SudoProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { useDraftStatus } from '@/core/hooks/use-draft-status';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { isSudoValid, useAuthSession } from '@/features/auth/hooks/use-session';
import { appsApi } from '../api/apps.api';

function buildAikarFlagsClient(ramGb: number): string {
  const ramMb = Math.round(ramGb * 1024);
  const highMem = ramGb >= 12;
  return [
    '# Aikar Flags otimizadas (VM Control)',
    `-Xms${ramMb}M`,
    `-Xmx${ramMb}M`,
    '-XX:+UseG1GC',
    '-XX:+ParallelRefProcEnabled',
    '-XX:MaxGCPauseMillis=200',
    '-XX:+UnlockExperimentalVMOptions',
    '-XX:+DisableExplicitGC',
    '-XX:+AlwaysPreTouch',
    `-XX:G1NewSizePercent=${highMem ? 40 : 30}`,
    `-XX:G1MaxNewSizePercent=${highMem ? 50 : 40}`,
    `-XX:G1HeapRegionSize=${highMem ? '16M' : '8M'}`,
    `-XX:G1ReservePercent=${highMem ? 15 : 20}`,
    '-XX:G1HeapWastePercent=5',
    '-XX:G1MixedGCCountTarget=4',
    `-XX:InitiatingHeapOccupancyPercent=${highMem ? 20 : 15}`,
    '-XX:G1MixedGCLiveThresholdPercent=90',
    '-XX:G1RSetUpdatingPauseTimePercent=5',
    '-XX:SurvivorRatio=32',
    '-XX:+PerfDisableSharedMem',
    '-XX:MaxTenuringThreshold=1',
  ].join('\n');
}

function buildZgcFlagsClient(ramGb: number): string {
  const ramMb = Math.round(ramGb * 1024);
  return [
    '# Generational ZGC (recomendado para Java 21+)',
    `-Xms${ramMb}M`,
    `-Xmx${ramMb}M`,
    '-XX:+UseZGC',
    '-XX:+ZGenerational',
    '-XX:+AlwaysPreTouch',
    '-XX:+DisableExplicitGC',
  ].join('\n');
}

export function MinecraftDiagnosticsPanel() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const { requestSudo } = useSudo();
  const dpInputRef = useRef<HTMLInputElement | null>(null);
  const [dpUploadWorld, setDpUploadWorld] = useState<string | null>(null);

  const [selectedCrash, setSelectedCrash] = useState<MinecraftCrashReportDetail | null>(null);
  const [jvmText, setJvmText] = useState('');
  const jvmDraft = useDraftStatus();
  const [ramGb, setRamGb] = useState(8);

  const worldsQuery = useQuery({
    queryKey: queryKeys.apps.minecraftWorlds,
    queryFn: appsApi.listWorlds,
  });

  const crashQuery = useQuery({
    queryKey: queryKeys.apps.minecraftCrashReports,
    queryFn: appsApi.listCrashReports,
  });

  const jvmQuery = useQuery({
    queryKey: queryKeys.apps.minecraftJvm,
    queryFn: appsApi.getJvmConfig,
  });

  useEffect(() => {
    if (jvmQuery.data && !jvmDraft.dirty) {
      setJvmText(jvmQuery.data.rawArgs);
      if (jvmQuery.data.xmxMb) {
        setRamGb(Math.max(2, Math.round(jvmQuery.data.xmxMb / 1024)));
      }
    }
  }, [jvmQuery.data, jvmDraft.dirty]);

  const toggleDatapackMutation = useMutation({
    mutationFn: ({ worldName, fileName, enable }: { worldName: string; fileName: string; enable: boolean }) =>
      appsApi.toggleDatapack(worldName, fileName, enable),
    onSuccess: (_, vars) => {
      toast.success(`Datapack ${vars.fileName} ${vars.enable ? 'ativado' : 'desativado'} (execute /reload ou reinicie).`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftWorlds });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alternar datapack.'),
  });

  const readCrashMutation = useMutation({
    mutationFn: (fileName: string) => appsApi.readCrashReport(fileName),
    onSuccess: (detail) => setSelectedCrash(detail),
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao abrir crash report.'),
  });

  const saveJvmMutation = useMutation({
    mutationFn: (vars: { rawArgs: string; revision: number }) => appsApi.updateJvmConfig(vars.rawArgs),
    onSuccess: (saved, vars) => {
      qc.setQueryData(queryKeys.apps.minecraftJvm, saved);
      jvmDraft.markSaved(vars.revision);
      toast.success('user_jvm_args.txt salvo! Reinicie o servidor para aplicar as novas flags JVM.');
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJvm });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar flags JVM.'),
  });

  const handleUploadDatapack = async (file: File | undefined) => {
    if (!file || !dpUploadWorld) return;
    if (!isSudoValid(session)) {
      const ok = await requestSudo();
      if (!ok) return;
    }
    try {
      const uploaded = await appsApi.uploadDatapack(dpUploadWorld, file);
      toast.success(`Datapack ${uploaded.fileName} enviado para "${dpUploadWorld}"!`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftWorlds });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao enviar datapack.');
    } finally {
      setDpUploadWorld(null);
    }
  };

  const hostMaxGb = Math.max(4, Math.min(32, Math.floor((jvmQuery.data?.hostRamMb ?? 16384) / 1024) - 2));

  return (
    <div className="space-y-4">
      <input
        ref={dpInputRef}
        type="file"
        accept=".zip"
        className="hidden"
        onChange={(e) => {
          void handleUploadDatapack(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* 1. Mundos & Datapacks */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Globe className="h-4 w-4 text-primary" />
              Mundos, Dimensões &amp; Datapacks ({worldsQuery.data?.length ?? 0})
            </CardTitle>
            <CardDescription className="text-xs">
              Inspecione o tamanho real em disco de cada mundo e ative/envie datapacks <code>.zip</code>.
            </CardDescription>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void worldsQuery.refetch()}
            disabled={worldsQuery.isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${worldsQuery.isFetching ? 'animate-spin' : ''}`} />
          </Button>
        </CardHeader>
        <CardContent>
          {worldsQuery.isError ? (
            <QueryErrorCard
              error={worldsQuery.error}
              title="Erro ao listar mundos"
              onRetry={() => void worldsQuery.refetch()}
              isRetrying={worldsQuery.isFetching}
            />
          ) : worldsQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !worldsQuery.data?.length ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Nenhum mundo detectado no diretório do servidor.
            </p>
          ) : (
            <div className="space-y-3">
              {worldsQuery.data.map((w) => (
                <div key={w.name} className="space-y-3 rounded-lg border bg-muted/15 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{w.name}</span>
                      {w.isActiveLevel && <Badge variant="success">Mundo Ativo</Badge>}
                      <Badge variant="outline" className="font-mono">
                        {formatBytes(w.sizeBytes)}
                      </Badge>
                      {w.dimensions.map((dim) => (
                        <Badge key={dim} variant="secondary" className="text-[10px]">
                          {dim}
                        </Badge>
                      ))}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => {
                        setDpUploadWorld(w.name);
                        dpInputRef.current?.click();
                      }}
                    >
                      <Upload className="h-3 w-3" /> Enviar Datapack .zip (PIN)
                    </Button>
                  </div>

                  {w.datapacks.length > 0 ? (
                    <div className="divide-y rounded-md border bg-card font-mono text-xs">
                      {w.datapacks.map((dp) => (
                        <div
                          key={`${dp.enabled}-${dp.fileName}`}
                          className="flex items-center justify-between gap-2 px-3 py-1.5"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate">{dp.fileName}</span>
                            {dp.isDirectory && (
                              <Badge variant="outline" className="text-[10px]">
                                pasta
                              </Badge>
                            )}
                            {!dp.isDirectory && (
                              <span className="text-[10px] text-muted-foreground">
                                {formatBytes(dp.sizeBytes)}
                              </span>
                            )}
                          </div>
                          {!dp.isDirectory && (
                            <Switch
                              checked={dp.enabled}
                              disabled={toggleDatapackMutation.isPending}
                              onCheckedChange={(checked) =>
                                toggleDatapackMutation.mutate({
                                  worldName: w.name,
                                  fileName: dp.fileName,
                                  enable: checked,
                                })
                              }
                            />
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Nenhum datapack instalado em <code>{w.name}/datapacks</code>.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Crash Reports + JVM Flags lado a lado */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* Crash Reports */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm">
                <FileWarning className="h-4 w-4 text-amber-500" />
                Crash Reports ({crashQuery.data?.length ?? 0})
              </CardTitle>
              <CardDescription className="text-xs">
                Destaca automaticamente exceções e mods suspeitos em <code>crash-reports/</code>.
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void crashQuery.refetch()}
              disabled={crashQuery.isFetching}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${crashQuery.isFetching ? 'animate-spin' : ''}`} />
            </Button>
          </CardHeader>
          <CardContent>
            {crashQuery.isError ? (
              <QueryErrorCard
                error={crashQuery.error}
                title="Erro ao ler crash-reports"
                onRetry={() => void crashQuery.refetch()}
                isRetrying={crashQuery.isFetching}
              />
            ) : crashQuery.isLoading ? (
              <Skeleton className="h-40 w-full" />
            ) : !crashQuery.data?.length ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                Nenhum crash report registrado — ótimo sinal!
              </p>
            ) : (
              <div className="max-h-96 divide-y overflow-y-auto rounded-lg border text-xs">
                {crashQuery.data.map((cr) => (
                  <button
                    key={cr.fileName}
                    type="button"
                    onClick={() => readCrashMutation.mutate(cr.fileName)}
                    className="flex w-full flex-col gap-1.5 px-3 py-2.5 text-left transition-colors hover:bg-muted/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold">{cr.fileName}</span>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {formatDateTime(cr.createdAt)} · {formatBytes(cr.sizeBytes)}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-[11px] text-muted-foreground">{cr.summary}</p>
                    {cr.suspectedMods.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <AlertTriangle className="h-3 w-3 text-rose-500" />
                        {cr.suspectedMods.map((mod) => (
                          <Badge key={mod} variant="destructive" className="font-mono text-[10px]">
                            {mod}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* JVM & Aikar's Flags */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Cpu className="h-4 w-4 text-primary" />
                  JVM &amp; Aikar&apos;s Flags (<code>user_jvm_args.txt</code>)
                </CardTitle>
                <CardDescription className="text-xs">
                  Otimize o Garbage Collector e a memória RAM alocada sem editar arquivos manualmente.
                </CardDescription>
              </div>
              {jvmQuery.data && (
                <Badge variant="outline" className="font-mono text-[10px] uppercase">
                  Preset: {jvmQuery.data.preset}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            {jvmQuery.isError ? (
              <QueryErrorCard
                error={jvmQuery.error}
                title="Erro ao ler configurações JVM"
                onRetry={() => void jvmQuery.refetch()}
                isRetrying={jvmQuery.isFetching}
              />
            ) : jvmQuery.isLoading || !jvmQuery.data ? (
              <Skeleton className="h-44 w-full" />
            ) : (
              <>
                <div className="flex flex-wrap gap-2 rounded-md border bg-muted/20 p-2.5 font-mono text-[11px]">
                  <span>Host RAM: {(jvmQuery.data.hostRamMb / 1024).toFixed(1)} GB</span>
                  {jvmQuery.data.xmxMb && (
                    <span>· Atual Xmx: {(jvmQuery.data.xmxMb / 1024).toFixed(1)} GB</span>
                  )}
                  {jvmQuery.data.k8sMemoryEnv && (
                    <span>· K8s MEMORY env: {jvmQuery.data.k8sMemoryEnv}</span>
                  )}
                </div>

                <div className="space-y-2 rounded-md border bg-muted/15 p-3">
                  <div className="flex items-center justify-between">
                    <label htmlFor="mc-ram-slider" className="font-medium">
                      Memória para preset: <strong className="font-mono">{ramGb} GB</strong>
                    </label>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Máx. seguro: {hostMaxGb} GB
                    </span>
                  </div>
                  <input
                    id="mc-ram-slider"
                    type="range"
                    min={2}
                    max={hostMaxGb}
                    step={1}
                    value={Math.min(ramGb, hostMaxGb)}
                    onChange={(e) => setRamGb(Number(e.target.value))}
                    className="w-full accent-primary"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => {
                        jvmDraft.touch();
                        setJvmText(buildAikarFlagsClient(ramGb));
                      }}
                    >
                      <Sparkles className="h-3 w-3" /> Gerar Aikar&apos;s G1GC ({ramGb} GB)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => {
                        jvmDraft.touch();
                        setJvmText(buildZgcFlagsClient(ramGb));
                      }}
                    >
                      Gerar ZGC Java 21+ ({ramGb} GB)
                    </Button>
                  </div>
                </div>

                <textarea
                  rows={9}
                  value={jvmText}
                  onChange={(e) => {
                    jvmDraft.touch();
                    setJvmText(e.target.value);
                  }}
                  placeholder="# Flags JVM (uma por linha, ex: -Xmx8G)"
                  className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs leading-relaxed"
                />

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={saveJvmMutation.isPending || !jvmDraft.dirty}
                    onClick={() =>
                      saveJvmMutation.mutate({ rawArgs: jvmText, revision: jvmDraft.currentRevision() })
                    }
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saveJvmMutation.isPending ? 'Salvando...' : 'Salvar user_jvm_args.txt (PIN)'}
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Dialog Visualizador de Crash Report */}
      <Dialog open={Boolean(selectedCrash)} onOpenChange={(o) => !o && setSelectedCrash(null)}>
        <DialogContent className="max-h-[85vh] max-w-4xl overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">{selectedCrash?.fileName}</DialogTitle>
            <DialogDescription className="text-xs">
              {selectedCrash?.summary}
              {selectedCrash?.truncated ? ' (exibindo primeiros 256 KiB)' : ''}
            </DialogDescription>
          </DialogHeader>
          {selectedCrash && selectedCrash.suspectedMods.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium text-muted-foreground">Mods suspeitos:</span>
              {selectedCrash.suspectedMods.map((mod) => (
                <Badge key={mod} variant="destructive" className="font-mono text-[10px]">
                  {mod}
                </Badge>
              ))}
            </div>
          )}
          <pre className="min-h-0 flex-1 overflow-auto rounded-md border bg-zinc-950 p-3 font-mono text-[11px] leading-relaxed text-zinc-200">
            {selectedCrash?.content}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}
