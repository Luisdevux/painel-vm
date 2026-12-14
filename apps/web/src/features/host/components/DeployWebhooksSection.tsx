import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Webhook,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  DeployPostActionType,
  DeployWebhookProvider,
  GitRepoSummary,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { hostApi } from '../api/host.api';

const POST_ACTION_LABELS: Record<DeployPostActionType, string> = {
  none: 'Apenas git pull',
  systemd_restart: 'git pull + Reiniciar serviço systemd',
  k8s_rollout_restart: 'git pull + K8s Rollout Restart',
  docker_compose_up: 'git pull + Docker Compose Up',
  self_panel_update: 'Auto-Update do Próprio Painel (systemd-run)',
};

const NEEDS_TARGET = new Set<DeployPostActionType>([
  'systemd_restart',
  'k8s_rollout_restart',
  'docker_compose_up',
]);

function targetPlaceholder(action: DeployPostActionType): string {
  if (action === 'systemd_restart') return 'Ex: meu-app.service';
  if (action === 'k8s_rollout_restart') return 'namespace/deployment/nome (ex: app/deployment/api)';
  if (action === 'docker_compose_up') return 'Nome da stack Compose em /aplicacoes';
  return '';
}

export function DeployWebhooksSection({
  repos,
  publicOrigin,
}: {
  repos: GitRepoSummary[];
  publicOrigin?: string;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const webhooksQuery = useQuery({
    queryKey: queryKeys.host.gitWebhooks,
    queryFn: hostApi.getGitWebhooks,
  });

  const [name, setName] = useState('');
  const [repoName, setRepoName] = useState('');
  const [provider, setProvider] = useState<DeployWebhookProvider>('github');
  const [branch, setBranch] = useState('main');
  const [postActionType, setPostActionType] = useState<DeployPostActionType>('none');
  const [postActionTarget, setPostActionTarget] = useState('');
  const [revealedSecret, setRevealedSecret] = useState<{
    name: string;
    url: string;
    provider: DeployWebhookProvider;
    secret: string;
  } | null>(null);
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);

  const originBase = (publicOrigin || window.location.origin).replace(/\/+$/, '');

  const invalidate = () => void qc.invalidateQueries({ queryKey: queryKeys.host.gitWebhooks });

  const createMutation = useMutation({
    mutationFn: hostApi.createGitWebhook,
    onSuccess: (res) => {
      invalidate();
      setRevealedSecret({
        name: res.webhook.name,
        url: `${originBase}${res.webhook.webhookPath}`,
        provider: res.webhook.provider,
        secret: res.secret,
      });
      setName('');
      setPostActionTarget('');
      toast.success('Webhook de auto-deploy criado! Copie o segredo agora (exibido apenas uma vez).');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar webhook.'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      hostApi.updateGitWebhook(id, { enabled }),
    onSuccess: () => {
      invalidate();
      toast.success('Webhook atualizado.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar webhook.'),
  });

  const rotateMutation = useMutation({
    mutationFn: hostApi.rotateGitWebhookSecret,
    onSuccess: (res) => {
      invalidate();
      setRevealedSecret({
        name: res.webhook.name,
        url: `${originBase}${res.webhook.webhookPath}`,
        provider: res.webhook.provider,
        secret: res.secret,
      });
      toast.success('Segredo rotacionado! Atualize o secret no GitHub/GitLab.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao rotacionar segredo.'),
  });

  const triggerMutation = useMutation({
    mutationFn: hostApi.triggerGitWebhook,
    onSuccess: (run) => {
      invalidate();
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepos });
      setExpandedRunId(run.id);
      if (run.status === 'success') {
        toast.success(`Deploy "${run.webhookName}" concluído em ${run.durationMs ?? 0}ms.`);
      } else {
        toast.error(`Deploy "${run.webhookName}" terminou com status: ${run.status}.`);
      }
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao disparar webhook.'),
  });

  const deleteMutation = useMutation({
    mutationFn: hostApi.deleteGitWebhook,
    onSuccess: () => {
      invalidate();
      toast.success('Webhook removido.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover webhook.'),
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const effectiveRepo =
      postActionType === 'self_panel_update' ? '__self__' : repoName || repos[0]?.name || '';
    if (!name.trim() || !effectiveRepo) {
      toast.error('Informe o nome e selecione o repositório.');
      return;
    }
    createMutation.mutate({
      name: name.trim(),
      repoName: effectiveRepo,
      provider,
      branch: branch.trim() || 'main',
      enabled: true,
      postActionType,
      postActionTarget: NEEDS_TARGET.has(postActionType) ? postActionTarget.trim() || null : null,
    });
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copiado!`);
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Webhook className="h-4 w-4 text-sky-500" />
            Webhooks de Auto-Deploy ({webhooksQuery.data?.webhooks.length ?? 0})
          </CardTitle>
          <CardDescription>
            Receba eventos <code className="font-mono">push</code> assinados do GitHub (<code className="font-mono">X-Hub-Signature-256</code>) ou GitLab (<code className="font-mono">X-Gitlab-Token</code>) para rodar <code className="font-mono">git pull</code> + restart seguro automaticamente.
          </CardDescription>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={webhooksQuery.isFetching}
          onClick={() => void webhooksQuery.refetch()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${webhooksQuery.isFetching ? 'animate-spin' : ''}`} />
          Atualizar
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        <form
          onSubmit={handleCreate}
          className="grid gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2 lg:grid-cols-6"
        >
          <div className="space-y-1 lg:col-span-2">
            <label htmlFor="wh-name" className="text-[11px] font-medium text-muted-foreground">
              Nome do Webhook
            </label>
            <Input
              id="wh-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Deploy API Produção"
              className="text-xs"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="wh-provider" className="text-[11px] font-medium text-muted-foreground">
              Provedor
            </label>
            <select
              id="wh-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as DeployWebhookProvider)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="github">GitHub (HMAC-SHA256)</option>
              <option value="gitlab">GitLab (Token)</option>
              <option value="generic">Genérico (HMAC/Token)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="wh-branch" className="text-[11px] font-medium text-muted-foreground">
              Branch autorizada
            </label>
            <Input
              id="wh-branch"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-1 lg:col-span-2">
            <label htmlFor="wh-action" className="text-[11px] font-medium text-muted-foreground">
              Ação após git pull
            </label>
            <select
              id="wh-action"
              value={postActionType}
              onChange={(e) => setPostActionType(e.target.value as DeployPostActionType)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              {(Object.keys(POST_ACTION_LABELS) as DeployPostActionType[]).map((a) => (
                <option key={a} value={a}>
                  {POST_ACTION_LABELS[a]}
                </option>
              ))}
            </select>
          </div>

          {postActionType !== 'self_panel_update' && (
            <div className="space-y-1 lg:col-span-2">
              <label htmlFor="wh-repo" className="text-[11px] font-medium text-muted-foreground">
                Repositório local
              </label>
              <select
                id="wh-repo"
                value={repoName || repos[0]?.name || ''}
                onChange={(e) => setRepoName(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2 font-mono text-xs"
              >
                {repos.length === 0 ? (
                  <option value="">Nenhum repositório encontrado</option>
                ) : (
                  repos.map((r) => (
                    <option key={r.name} value={r.name}>
                      {r.relativePath} ({r.branch})
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {NEEDS_TARGET.has(postActionType) && (
            <div className="space-y-1 lg:col-span-3">
              <label htmlFor="wh-target" className="text-[11px] font-medium text-muted-foreground">
                Alvo da ação pós-pull
              </label>
              <Input
                id="wh-target"
                value={postActionTarget}
                onChange={(e) => setPostActionTarget(e.target.value)}
                placeholder={targetPlaceholder(postActionType)}
                className="font-mono text-xs"
              />
            </div>
          )}

          <div className="flex items-end">
            <Button
              type="submit"
              size="sm"
              className="h-9 w-full"
              disabled={createMutation.isPending || !name.trim()}
            >
              <Plus className="h-3.5 w-3.5" /> Criar Webhook (PIN)
            </Button>
          </div>
        </form>

        {revealedSecret && (
          <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-emerald-600 dark:text-emerald-300">
                Credenciais geradas para “{revealedSecret.name}” — copie agora (não será exibido novamente)
              </span>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setRevealedSecret(null)}>
                Fechar
              </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Payload URL (POST · application/json):</span>
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded border bg-background px-2 py-1 font-mono text-[11px]">
                    {revealedSecret.url}
                  </code>
                  <Button
                    size="icon"
                    variant="outline"
                    className="h-7 w-7 shrink-0"
                    onClick={() => void copyText(revealedSecret.url, 'URL do webhook')}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">
                  {revealedSecret.provider === 'github'
                    ? 'Secret (GitHub HMAC-SHA256):'
                    : revealedSecret.provider === 'gitlab'
                      ? 'Secret Token (X-Gitlab-Token):'
                      : 'Secret (X-Webhook-Signature-256 ou X-Webhook-Token):'}
                </span>
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded border bg-background px-2 py-1 font-mono text-[11px]">
                    {revealedSecret.secret}
                  </code>
                  <Button
                    size="icon"
                    variant="outline"
                    className="h-7 w-7 shrink-0"
                    onClick={() => void copyText(revealedSecret.secret, 'Secret do webhook')}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-muted-foreground">
          <strong className="text-foreground">Nota Cloudflare Access:</strong> caso o painel esteja protegido por Cloudflare Zero Trust na raiz, adicione uma regra <em>Bypass</em> apenas para o caminho{' '}
          <code className="font-mono">/api/webhooks/deploy/*</code> — a segurança é garantida por verificação criptográfica HMAC-SHA256 / token.
        </p>

        {webhooksQuery.isError ? (
          <QueryErrorCard
            error={webhooksQuery.error}
            title="Erro ao carregar webhooks"
            onRetry={() => void webhooksQuery.refetch()}
            isRetrying={webhooksQuery.isFetching}
          />
        ) : webhooksQuery.isLoading ? (
          <Skeleton className="h-28 w-full" />
        ) : !webhooksQuery.data?.webhooks.length ? (
          <p className="py-4 text-center text-xs text-muted-foreground">
            Nenhum webhook cadastrado. Crie um acima para automatizar deploys via GitHub ou GitLab.
          </p>
        ) : (
          <div className="space-y-2">
            {webhooksQuery.data.webhooks.map((wh) => {
              const fullUrl = `${originBase}${wh.webhookPath}`;
              return (
                <div
                  key={wh.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{wh.name}</span>
                      <Badge variant="outline" className="font-mono text-[10px] uppercase">
                        {wh.provider}
                      </Badge>
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {wh.repoName} @ {wh.branch}
                      </Badge>
                      {wh.lastStatus === 'success' && <Badge variant="success">OK</Badge>}
                      {wh.lastStatus === 'failed' && <Badge variant="destructive">Falhou</Badge>}
                      {wh.lastStatus === 'running' && <Badge variant="warning">Executando</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                      <span className="truncate">{fullUrl}</span>
                      <span>· ação: {wh.postActionType}</span>
                      {wh.postActionTarget && <span>({wh.postActionTarget})</span>}
                      <span>· segredo: {wh.secretPreview}</span>
                      <span>· {wh.totalRuns} exec.</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Switch
                      checked={wh.enabled}
                      disabled={updateMutation.isPending}
                      onCheckedChange={(enabled) => updateMutation.mutate({ id: wh.id, enabled })}
                      aria-label={`Ativar webhook ${wh.name}`}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => void copyText(fullUrl, 'URL do webhook')}
                      title="Copiar URL do webhook"
                    >
                      <Copy className="h-3 w-3" /> URL
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      disabled={triggerMutation.isPending}
                      onClick={async () => {
                        if (await confirm(`Executar manualmente o deploy "${wh.name}" agora?`)) {
                          triggerMutation.mutate(wh.id);
                        }
                      }}
                      title="Disparar teste manual (PIN)"
                    >
                      <Play className="h-3 w-3" /> Rodar
                    </Button>
                    <Button
                      size="icon"
                      variant="outline"
                      className="h-7 w-7"
                      disabled={rotateMutation.isPending}
                      onClick={async () => {
                        if (
                          await confirm(
                            `Rotacionar o segredo de "${wh.name}"? O segredo anterior deixará de funcionar imediatamente.`,
                          )
                        ) {
                          rotateMutation.mutate(wh.id);
                        }
                      }}
                      title="Rotacionar secret (PIN)"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      disabled={deleteMutation.isPending}
                      onClick={async () => {
                        if (await confirm(`Remover webhook "${wh.name}"?`)) {
                          deleteMutation.mutate(wh.id);
                        }
                      }}
                      title="Remover webhook (PIN)"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Histórico recente de execuções */}
        {(webhooksQuery.data?.runs.length ?? 0) > 0 && (
          <div className="space-y-2 border-t pt-3">
            <h4 className="text-xs font-semibold text-muted-foreground">
              Últimas Execuções ({webhooksQuery.data!.runs.length})
            </h4>
            <div className="space-y-1.5">
              {webhooksQuery.data!.runs.slice(0, 10).map((run) => {
                const open = expandedRunId === run.id;
                return (
                  <div key={run.id} className="rounded-lg border p-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        className="flex flex-wrap items-center gap-2 text-left"
                        onClick={() => setExpandedRunId(open ? null : run.id)}
                      >
                        {run.status === 'success' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        ) : run.status === 'failed' ? (
                          <XCircle className="h-3.5 w-3.5 text-rose-500" />
                        ) : (
                          <Webhook className="h-3.5 w-3.5 text-muted-foreground" />
                        )}
                        <span className="font-semibold">{run.webhookName}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {run.trigger} · {run.branch}
                        </Badge>
                        {run.commitHash && (
                          <span className="font-mono text-[10px] text-primary">
                            {run.commitHash.slice(0, 7)}
                          </span>
                        )}
                        {run.durationMs != null && (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {run.durationMs}ms
                          </span>
                        )}
                      </button>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {formatDateTime(run.startedAt)}
                      </span>
                    </div>
                    {open && (
                      <pre className="mt-2 max-h-48 overflow-auto rounded border bg-black p-2.5 font-mono text-[11px] text-emerald-300">
                        {run.output || '(sem saída)'}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
