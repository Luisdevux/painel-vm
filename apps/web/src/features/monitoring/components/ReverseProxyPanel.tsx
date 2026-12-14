import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileCode2,
  Globe,
  Lock,
  RefreshCw,
  RotateCw,
  Save,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  ReverseProxyActionResult,
  ReverseProxyEngineName,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
import { LazyCodeEditor } from '@/components/shared/LazyCodeEditor';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { monitoringApi } from '../api/monitoring.api';

export function ReverseProxyPanel() {
  const confirm = useConfirm();
  const { theme } = useTheme();
  const qc = useQueryClient();

  const overviewQuery = useQuery({
    queryKey: queryKeys.host.proxyOverview,
    queryFn: monitoringApi.getReverseProxyOverview,
    staleTime: 30_000,
  });

  const [selectedEngine, setSelectedEngine] = useState<ReverseProxyEngineName | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [editorContent, setEditorContent] = useState('');
  const [originalContent, setOriginalContent] = useState('');
  const [reloadAfterSave, setReloadAfterSave] = useState(true);
  const [lastOutput, setLastOutput] = useState<ReverseProxyActionResult | null>(null);

  const engines = overviewQuery.data?.engines ?? [];
  const activeEngine =
    engines.find((e) => e.engine === selectedEngine) ?? engines[0] ?? null;

  useEffect(() => {
    if (!activeEngine) return;
    if (selectedEngine !== activeEngine.engine) {
      setSelectedEngine(activeEngine.engine);
    }
    if (
      !selectedPath ||
      !activeEngine.files.some((f) => f.path === selectedPath)
    ) {
      setSelectedPath(activeEngine.files[0]?.path ?? null);
    }
  }, [activeEngine, selectedEngine, selectedPath]);

  const fileQuery = useQuery({
    queryKey: queryKeys.host.proxyFile(activeEngine?.engine ?? 'none', selectedPath ?? ''),
    queryFn: () => monitoringApi.getReverseProxyFile(activeEngine!.engine, selectedPath!),
    enabled: Boolean(activeEngine && selectedPath),
  });

  useEffect(() => {
    if (fileQuery.data) {
      setEditorContent(fileQuery.data.content);
      setOriginalContent(fileQuery.data.content);
    }
  }, [fileQuery.data]);

  const validateMutation = useMutation({
    mutationFn: (engine: ReverseProxyEngineName) => monitoringApi.validateReverseProxy(engine),
    onSuccess: (res) => {
      setLastOutput(res);
      if (res.ok) toast.success(`Sintaxe ${res.engine} validada com sucesso.`);
      else toast.error(`Erro de sintaxe detectado em ${res.engine}.`);
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao validar configuração.'),
  });

  const reloadMutation = useMutation({
    mutationFn: (engine: ReverseProxyEngineName) => monitoringApi.reloadReverseProxy(engine),
    onSuccess: (res) => {
      setLastOutput(res);
      void qc.invalidateQueries({ queryKey: queryKeys.host.proxyOverview });
      if (res.ok) toast.success(`${res.engine} recarregado com zero downtime.`);
      else toast.error(`Falha ao recarregar ${res.engine}.`);
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao recarregar serviço.'),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      monitoringApi.saveReverseProxyFile({
        engine: activeEngine!.engine,
        path: selectedPath!,
        content: editorContent,
        reloadAfterSave,
      }),
    onSuccess: (res) => {
      setLastOutput(res);
      void qc.invalidateQueries({ queryKey: queryKeys.host.proxyOverview });
      if (res.ok) {
        setOriginalContent(editorContent);
        toast.success(
          res.reloaded
            ? 'Arquivo salvo, validado e proxy recarregado!'
            : 'Arquivo salvo e validado com sucesso.',
        );
      } else {
        toast.error(
          res.rolledBack
            ? 'Erro de sintaxe detectado — arquivo revertido automaticamente para a versão anterior.'
            : 'Falha ao validar arquivo salvo.',
        );
      }
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar arquivo.'),
  });

  const isDirty = editorContent !== originalContent;

  if (overviewQuery.isError) {
    return (
      <QueryErrorCard
        error={overviewQuery.error}
        title="Erro ao inspecionar Proxy Reverso (Caddy / Nginx)"
        onRetry={() => void overviewQuery.refetch()}
        isRetrying={overviewQuery.isFetching}
      />
    );
  }

  if (overviewQuery.isLoading) {
    return <Skeleton className="h-72 w-full" />;
  }

  if (!overviewQuery.data?.available || !activeEngine) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Server className="h-4 w-4 text-muted-foreground" />
            Nenhum Proxy Reverso Nativo Detectado (Caddy / Nginx)
          </CardTitle>
          <CardDescription>
            Esta VM não possui Caddy (<code className="font-mono">/etc/caddy</code>) nem Nginx (
            <code className="font-mono">/etc/nginx</code>) instalados no host.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs text-muted-foreground">
          <p className="leading-relaxed">
            Se você expõe suas aplicações usando <strong>Cloudflare Tunnel + Traefik (K3s)</strong>, não precisa instalar Caddy ou Nginx — utilize a aba{' '}
            <span className="font-medium text-foreground">Cloudflare Tunnel &amp; DNS</span>.
            Caso instale Caddy ou Nginx no servidor no futuro, esta aba detecta automaticamente os
            virtual hosts, certificados Let&apos;s Encrypt e arquivos editáveis.
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={overviewQuery.isFetching}
            onClick={() => void overviewQuery.refetch()}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', overviewQuery.isFetching && 'animate-spin')} />
            Verificar Novamente
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Cabeçalho do Engine */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <Server className="h-4 w-4 text-primary" />
              Proxy Reverso Nativo
              {engines.length > 1 && (
                <div className="flex items-center gap-1">
                  {engines.map((eng) => (
                    <Button
                      key={eng.engine}
                      size="sm"
                      variant={activeEngine.engine === eng.engine ? 'default' : 'outline'}
                      className="h-6 px-2 font-mono text-[11px] uppercase"
                      onClick={() => {
                        setSelectedEngine(eng.engine);
                        setSelectedPath(eng.files[0]?.path ?? null);
                        setLastOutput(null);
                      }}
                    >
                      {eng.engine}
                    </Button>
                  ))}
                </div>
              )}
              <Badge variant={activeEngine.active ? 'success' : 'warning'} className="font-mono text-[10px]">
                {activeEngine.engine} · {activeEngine.status}
              </Badge>
            </CardTitle>
            <CardDescription className="font-mono text-[11px]">
              {activeEngine.version ?? activeEngine.mainConfigPath} · {activeEngine.sites.length}{' '}
              virtual host(s) · {activeEngine.files.length} arquivo(s)
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={overviewQuery.isFetching}
              onClick={() => void overviewQuery.refetch()}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', overviewQuery.isFetching && 'animate-spin')} />
              Atualizar
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={validateMutation.isPending}
              onClick={() => validateMutation.mutate(activeEngine.engine)}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {activeEngine.engine === 'caddy' ? 'caddy validate' : 'nginx -t'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={reloadMutation.isPending}
              onClick={async () => {
                if (
                  await confirm(
                    `Validar sintaxe e recarregar ${activeEngine.engine}.service com zero downtime?`,
                  )
                ) {
                  reloadMutation.mutate(activeEngine.engine);
                }
              }}
            >
              <RotateCw className={cn('h-3.5 w-3.5', reloadMutation.isPending && 'animate-spin')} />
              Recarregar (PIN)
            </Button>
          </div>
        </CardHeader>

        {/* Virtual Hosts & TLS */}
        <CardContent className="space-y-3">
          {lastOutput && (
            <div
              className={cn(
                'rounded-lg border p-3 font-mono text-[11px]',
                lastOutput.ok
                  ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
              )}
            >
              <div className="mb-1 flex items-center gap-1.5 font-sans text-xs font-semibold">
                {lastOutput.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                {lastOutput.ok
                  ? 'Validação / Reload concluído'
                  : lastOutput.rolledBack
                    ? 'Validação falhou — Rollback automático aplicado'
                    : 'Falha na validação'}
              </div>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words">
                {lastOutput.output}
              </pre>
            </div>
          )}

          {activeEngine.sites.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Nenhum bloco de virtual host detectado nos arquivos de configuração.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {activeEngine.sites.map((site, idx) => (
                <div
                  key={`${site.configPath}-${idx}`}
                  className="space-y-1.5 rounded-lg border bg-muted/15 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Globe className="h-3.5 w-3.5 text-primary" />
                      <span className="break-all font-mono font-semibold">
                        {site.domains.join(', ')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {!site.enabled && (
                        <Badge variant="secondary" className="text-[10px]">
                          Desativado
                        </Badge>
                      )}
                      {site.tlsEnabled && (
                        <Badge
                          variant={
                            site.tlsDaysRemaining != null && site.tlsDaysRemaining <= 7
                              ? 'destructive'
                              : site.tlsDaysRemaining != null && site.tlsDaysRemaining <= 14
                                ? 'warning'
                                : 'success'
                          }
                          className="gap-1 font-mono text-[10px]"
                          title={
                            site.tlsExpiresAt
                              ? `Certificado${site.tlsIssuer ? ` (${site.tlsIssuer})` : ''} · expira em ${formatDateTime(site.tlsExpiresAt)}`
                              : 'HTTPS / TLS habilitado'
                          }
                        >
                          <Lock className="h-2.5 w-2.5" />
                          {site.tlsDaysRemaining != null
                            ? site.tlsDaysRemaining <= 0
                              ? 'TLS EXPIRADO'
                              : `TLS ${site.tlsDaysRemaining}d`
                            : 'TLS'}
                        </Badge>
                      )}
                    </div>
                  </div>
                  {site.upstreams.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] text-muted-foreground">
                      <ArrowRight className="h-3 w-3 shrink-0" />
                      <span className="break-all">{site.upstreams.join(', ')}</span>
                    </div>
                  )}
                  <div className="font-mono text-[10px] text-muted-foreground/80">
                    {site.configPath}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Editor de Arquivos com Validação Preflight e Rollback Atômico */}
      {activeEngine.files.length > 0 && (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileCode2 className="h-4 w-4 text-primary" />
                Editor de Configuração ({activeEngine.engine})
              </CardTitle>
              <CardDescription>
                Backup automático + validação de sintaxe antes de aplicar; se houver erro, a versão anterior é restaurada imediatamente.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 rounded-md border bg-muted/30 px-2.5 py-1 text-xs">
                <Switch checked={reloadAfterSave} onCheckedChange={setReloadAfterSave} />
                <span className="text-muted-foreground">Recarregar ao salvar</span>
              </label>
              <Button
                size="sm"
                disabled={!isDirty || saveMutation.isPending || !selectedPath}
                onClick={async () => {
                  if (
                    await confirm(
                      `Salvar alterações em "${selectedPath}"${reloadAfterSave ? ` e recarregar ${activeEngine.engine}` : ''}?`,
                    )
                  ) {
                    saveMutation.mutate();
                  }
                }}
              >
                <Save className="h-3.5 w-3.5" />
                {saveMutation.isPending ? 'Validando & Salvando...' : 'Salvar (PIN)'}
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {activeEngine.files.map((file) => (
                <Button
                  key={file.path}
                  size="sm"
                  variant={selectedPath === file.path ? 'default' : 'outline'}
                  className="h-7 gap-1.5 font-mono text-[11px]"
                  onClick={async () => {
                    if (isDirty && !(await confirm('Descartar alterações não salvas no arquivo atual?'))) {
                      return;
                    }
                    setSelectedPath(file.path);
                  }}
                >
                  <span>{file.name}</span>
                  <span className="opacity-65">({formatBytes(file.sizeBytes)})</span>
                </Button>
              ))}
            </div>

            {fileQuery.isError ? (
              <QueryErrorCard
                error={fileQuery.error}
                title="Erro ao ler arquivo de configuração"
                onRetry={() => void fileQuery.refetch()}
                isRetrying={fileQuery.isFetching}
              />
            ) : fileQuery.isLoading ? (
              <Skeleton className="h-72 w-full" />
            ) : (
              <div className="overflow-hidden rounded-lg border">
                <LazyCodeEditor
                  value={editorContent}
                  onChange={setEditorContent}
                  height="380px"
                  language="plain"
                  themeMode={theme}
                />
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
