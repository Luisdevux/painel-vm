import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  Copy,
  Download,
  GitBranch,
  GitCommitHorizontal,
  History,
  KeyRound,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatDateTime } from '@/core/utils/format';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { useSystemStatus } from '@/features/overview/hooks/use-overview';
import { hostApi } from '../api/host.api';
import { DeployWebhooksSection } from '../components/DeployWebhooksSection';

export function GitDeployPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: session } = useAuthSession();
  const isOwner = Boolean(session?.isOwner);
  const { data: sysStatus } = useSystemStatus();
  const serviceName = sysStatus?.panelServiceName ?? 'vmcontrol.service';
  const appsRoot = sysStatus?.aplicacoesRoot || '~/aplicacoes';
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [busyRepo, setBusyRepo] = useState<string | null>(null);
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneFolder, setCloneFolder] = useState('');
  const [cloneBranch, setCloneBranch] = useState('');
  const [knownHostInput, setKnownHostInput] = useState('');
  const [lastGitOutput, setLastGitOutput] = useState<string | null>(null);

  const sshIdentityQuery = useQuery({
    queryKey: queryKeys.host.sshIdentity,
    queryFn: hostApi.getSshIdentity,
  });

  const genSshKeyMutation = useMutation({
    mutationFn: hostApi.generateSshIdentity,
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.host.sshIdentity, updated);
      toast.success('Chave SSH ED25519 da VM pronta para copiar!');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao gerar chave SSH.'),
  });

  const addKnownHostMutation = useMutation({
    mutationFn: (host: string) => hostApi.addKnownHost({ host }),
    onSuccess: (updated, host) => {
      qc.setQueryData(queryKeys.host.sshIdentity, updated);
      setKnownHostInput('');
      toast.success(`Host ${host} adicionado em ~/.ssh/known_hosts.`);
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao adicionar known_host.'),
  });

  const selfUpdateQuery = useQuery({
    queryKey: queryKeys.host.selfUpdate,
    queryFn: () => hostApi.getSelfUpdateStatus(false),
    refetchInterval: (query) => (query.state.data?.updateRunning ? 3_000 : 30_000),
  });

  const reposQuery = useQuery({
    queryKey: queryKeys.host.gitRepos,
    queryFn: hostApi.listGitRepos,
  });

  const repoDetailsQuery = useQuery({
    queryKey: queryKeys.host.gitRepoDetails(selectedRepo ?? 'none'),
    queryFn: () => hostApi.getGitRepoDetails(selectedRepo!),
    enabled: Boolean(selectedRepo),
  });

  const checkUpdatesMutation = useMutation({
    mutationFn: () => hostApi.getSelfUpdateStatus(true),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.host.selfUpdate, data);
      toast.success(
        data.behindCount > 0
          ? `${data.behindCount} commit(s) disponível(is) em origin/${data.branch}.`
          : 'Painel já está na última versão de origin.',
      );
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao checar atualizações.'),
  });

  const runSelfUpdateMutation = useMutation({
    mutationFn: hostApi.triggerSelfUpdate,
    onSuccess: (res) => {
      toast.success(res.message);
      void qc.invalidateQueries({ queryKey: queryKeys.host.selfUpdate });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao iniciar atualização.'),
  });

  const rollbackMutation = useMutation({
    mutationFn: (targetCommit: string) => hostApi.rollbackSelfUpdate({ targetCommit }),
    onSuccess: (res) => {
      toast.warning(res.message);
      void qc.invalidateQueries({ queryKey: queryKeys.host.selfUpdate });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao executar rollback.'),
  });

  const fetchRepoMutation = useMutation({
    mutationFn: (name: string) => {
      setBusyRepo(name);
      return hostApi.fetchGitRepo(name);
    },
    onSuccess: (res, name) => {
      setLastGitOutput(res.output);
      toast.success(`git fetch concluído em ${name}.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepos });
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepoDetails(name) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no git fetch.'),
    onSettled: () => setBusyRepo(null),
  });

  const pullRepoMutation = useMutation({
    mutationFn: (name: string) => {
      setBusyRepo(name);
      return hostApi.pullGitRepo(name);
    },
    onSuccess: (res, name) => {
      setLastGitOutput(res.output);
      toast.success(`git pull concluído em ${name}.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepos });
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepoDetails(name) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no git pull.'),
    onSettled: () => setBusyRepo(null),
  });

  const checkoutMutation = useMutation({
    mutationFn: ({ name, branch }: { name: string; branch: string }) =>
      hostApi.checkoutGitBranch(name, { branch }),
    onSuccess: (res, { name, branch }) => {
      setLastGitOutput(res.output);
      toast.success(`${name} alterado para branch ${branch}.`);
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepos });
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepoDetails(name) });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no git checkout.'),
  });

  const cloneMutation = useMutation({
    mutationFn: hostApi.cloneGitRepo,
    onSuccess: (res) => {
      setLastGitOutput(res.output);
      setCloneUrl('');
      setCloneFolder('');
      setCloneBranch('');
      toast.success('Repositório clonado em /aplicacoes.');
      void qc.invalidateQueries({ queryKey: queryKeys.host.gitRepos });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao clonar repositório.'),
  });

  const handleClone = (e: FormEvent) => {
    e.preventDefault();
    if (!cloneUrl.trim() || !cloneFolder.trim()) return;
    cloneMutation.mutate({
      url: cloneUrl.trim(),
      folderName: cloneFolder.trim(),
      branch: cloneBranch.trim() || undefined,
    });
  };

  const su = selfUpdateQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Git Hub & Auto-Deploy do Painel"
        description="Atualize o próprio painel com 1 clique (systemd-run), faça rollback e opere repositórios em /aplicacoes sem SSH."
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void selfUpdateQuery.refetch();
              void reposQuery.refetch();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Atualizar
          </Button>
        }
      />

      {/* AUTO-UPDATE DO PRÓPRIO PAINEL */}
      <Card className="border-primary/30">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Rocket className="h-4 w-4 text-primary" />
              Auto-Deploy do VM Control v2
              {su?.updateRunning && <Badge variant="warning">EM EXECUÇÃO</Badge>}
              {su && !su.updateRunning && su.behindCount > 0 && (
                <Badge variant="info">{su.behindCount} novo(s) commit(s)</Badge>
              )}
              {su && !su.updateRunning && su.behindCount === 0 && (
                <Badge variant="success">Atualizado</Badge>
              )}
            </CardTitle>
            <CardDescription className="font-mono text-xs">
              {selfUpdateQuery.isError
                ? 'Erro ao consultar versão instalada do painel.'
                : su
                  ? `Branch ${su.branch} · HEAD ${su.currentShortHash} — ${su.currentSubject}`
                  : 'Verificando versão instalada...'}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={checkUpdatesMutation.isPending}
              onClick={() => checkUpdatesMutation.mutate()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkUpdatesMutation.isPending ? 'animate-spin' : ''}`} />
              Checar GitHub
            </Button>
            {isOwner && (
              <Button
                size="sm"
                disabled={runSelfUpdateMutation.isPending || Boolean(su?.updateRunning)}
                onClick={async () => {
                  if (
                    await confirm({
                      title: 'Atualizar VM Control agora?',
                      description:
                        `Inicia git pull + build + restart automático do ${serviceName} na VM. A conexão cairá por ~3s no restart.`,
                      confirmLabel: 'Atualizar Agora',
                      variant: 'default',
                    })
                  ) {
                    runSelfUpdateMutation.mutate();
                  }
                }}
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                Atualizar Painel Agora (PIN)
              </Button>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {su?.pendingCommits && su.pendingCommits.length > 0 && (
            <div className="space-y-3 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-sky-400">
                  Notas da Atualização (Changelog pendente em origin/{su.branch}):
                </div>
                {(su.pendingFilesChanged ?? 0) > 0 && (
                  <div className="flex items-center gap-1.5 font-mono text-[11px]">
                    <Badge variant="outline" className="text-[10px]">
                      {su.pendingFilesChanged} arq.
                    </Badge>
                    <span className="text-emerald-500">+{su.pendingInsertions ?? 0}</span>
                    <span className="text-rose-500">-{su.pendingDeletions ?? 0}</span>
                  </div>
                )}
              </div>

              {su.changelogGroups && su.changelogGroups.length > 0 ? (
                <div className="space-y-2.5">
                  {su.changelogGroups.map((grp) => (
                    <div key={grp.category} className="space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {grp.category} ({grp.commits.length})
                      </div>
                      {grp.commits.map((c) => (
                        <div
                          key={c.hash}
                          className="flex items-center justify-between gap-2 font-mono text-xs"
                        >
                          <span className="truncate">
                            <strong className="text-primary">{c.shortHash}</strong> {c.subject}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {c.author}
                          </span>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                su.pendingCommits.map((c) => (
                  <div key={c.hash} className="flex items-center justify-between gap-2 font-mono text-xs">
                    <span className="truncate">
                      <strong className="text-primary">{c.shortHash}</strong> {c.subject}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{c.author}</span>
                  </div>
                ))
              )}

              {su.pendingDiffStat && (
                <details className="rounded border bg-background/60 p-2">
                  <summary className="cursor-pointer font-mono text-[11px] text-muted-foreground">
                    Ver arquivos alterados (git diff --stat)
                  </summary>
                  <pre className="mt-2 max-h-40 overflow-auto font-mono text-[10px] text-foreground">
                    {su.pendingDiffStat}
                  </pre>
                </details>
              )}
            </div>
          )}

          {su?.lastLog && (
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">
                Log do último deploy (.vmcontrol/update/self-update.log):
              </div>
              <pre className="max-h-52 overflow-auto rounded-lg border bg-black p-3 font-mono text-[11px] text-emerald-300">
                {su.lastLog}
              </pre>
            </div>
          )}

          {su?.recentCommits && su.recentCommits.length > 1 && (
            <details className="rounded-lg border p-3">
              <summary className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                <History className="h-3.5 w-3.5 text-muted-foreground" />
                Histórico & Rollback de Emergência ({su.recentCommits.length} commits recentes)
              </summary>
              <div className="mt-3 space-y-1.5">
                {su.recentCommits.map((c, idx) => (
                  <div
                    key={c.hash}
                    className="flex flex-col gap-2 rounded border px-2.5 py-2 font-mono text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 break-words">
                      <span className="font-semibold text-primary">{c.shortHash}</span>{' '}
                      <span>{c.subject}</span>
                      <span className="ml-2 whitespace-nowrap text-[10px] text-muted-foreground">
                        {formatDateTime(c.date)}
                      </span>
                    </div>
                    {idx === 0 ? (
                      <Badge variant="success" className="text-[10px]">
                        Atual
                      </Badge>
                    ) : isOwner ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        disabled={rollbackMutation.isPending || Boolean(su.updateRunning)}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: `Rollback para ${c.shortHash}?`,
                              description: `Executa git reset --hard + rebuild para "${c.subject}".`,
                              confirmLabel: 'Executar Rollback',
                            })
                          ) {
                            rollbackMutation.mutate(c.hash);
                          }
                        }}
                      >
                        <RotateCcw className="h-3 w-3" /> Rollback
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </details>
          )}
        </CardContent>
      </Card>

      {/* CHAVE SSH DE SAÍDA (DEPLOY KEY PARA GIT PRIVADO) */}
      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="h-4 w-4 text-primary" />
              Chave SSH da VM (Deploy Key para Repositórios Privados)
            </CardTitle>
            <CardDescription className="text-xs">
              Copie a chave pública abaixo e adicione em GitHub/GitLab → Deploy Keys para clonar e atualizar repositórios privados sem SSH.
            </CardDescription>
          </div>
          {!sshIdentityQuery.isError && !sshIdentityQuery.isLoading && !sshIdentityQuery.data?.exists && (
            <Button
              size="sm"
              variant="outline"
              disabled={genSshKeyMutation.isPending}
              onClick={() => genSshKeyMutation.mutate()}
            >
              <KeyRound className="h-3.5 w-3.5" /> Gerar Chave ED25519 (PIN)
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {sshIdentityQuery.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : sshIdentityQuery.isError ? (
            <p className="text-rose-500">
              Erro ao consultar chave SSH da VM:{' '}
              {sshIdentityQuery.error instanceof ApiClientError
                ? sshIdentityQuery.error.message
                : 'falha de comunicação.'}
            </p>
          ) : sshIdentityQuery.data?.publicKey ? (
            <div className="space-y-2">
              <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between">
                <code className="min-w-0 break-all font-mono text-[11px] text-foreground">
                  {sshIdentityQuery.data.publicKey}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 text-xs"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(sshIdentityQuery.data!.publicKey!);
                      toast.success('Chave pública copiada!');
                    } catch {
                      toast.error('Falha ao copiar chave.');
                    }
                  }}
                >
                  <Copy className="h-3 w-3" /> Copiar
                </Button>
              </div>
              {sshIdentityQuery.data.fingerprint && (
                <div className="break-all font-mono text-[11px] text-muted-foreground">
                  Fingerprint: {sshIdentityQuery.data.fingerprint}
                </div>
              )}
            </div>
          ) : (
            <p className="text-muted-foreground">
              Nenhuma chave SSH de saída (~/.ssh/id_ed25519) encontrada ainda nesta VM. Clique em "Gerar Chave ED25519 (PIN)" acima.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <span className="flex items-center gap-1 font-medium text-muted-foreground">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" /> Hosts confiáveis (known_hosts):
            </span>
            {['github.com', 'gitlab.com', 'gitlab.fslab.dev', 'bitbucket.org'].map((host) => {
              const present = sshIdentityQuery.data?.knownHosts.includes(host);
              return (
                <Button
                  key={host}
                  type="button"
                  size="sm"
                  variant={present ? 'secondary' : 'outline'}
                  className="h-7 text-[11px] font-mono"
                  disabled={addKnownHostMutation.isPending}
                  onClick={() => addKnownHostMutation.mutate(host)}
                >
                  {present ? `✓ ${host}` : `+ ${host}`}
                </Button>
              );
            })}
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (knownHostInput.trim()) addKnownHostMutation.mutate(knownHostInput.trim());
              }}
            >
              <Input
                value={knownHostInput}
                onChange={(e) => setKnownHostInput(e.target.value)}
                placeholder="git.empresa.com"
                className="h-7 w-36 font-mono text-[11px]"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[11px]"
                disabled={!knownHostInput.trim() || addKnownHostMutation.isPending}
              >
                + Host
              </Button>
            </form>
          </div>
        </CardContent>
      </Card>

      {/* CLONAR REPOSITÓRIO */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Plus className="h-4 w-4" /> Clonar Novo Repositório em /aplicacoes (PIN)
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleClone} className="grid gap-2 md:grid-cols-[1.6fr_1fr_160px_auto]">
            <Input
              value={cloneUrl}
              onChange={(e) => setCloneUrl(e.target.value)}
              placeholder="https://github.com/usuario/repo.git ou git@github.com:..."
              className="font-mono text-xs"
            />
            <Input
              value={cloneFolder}
              onChange={(e) => setCloneFolder(e.target.value)}
              placeholder="pasta-destino"
              className="font-mono text-xs"
            />
            <Input
              value={cloneBranch}
              onChange={(e) => setCloneBranch(e.target.value)}
              placeholder="branch (opcional)"
              className="font-mono text-xs"
            />
            <Button type="submit" size="sm" className="h-9" disabled={cloneMutation.isPending || !cloneUrl.trim() || !cloneFolder.trim()}>
              <Download className="h-3.5 w-3.5" /> Clonar
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* HUB DE REPOSITÓRIOS */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <GitBranch className="h-4 w-4 text-primary" /> Repositórios Descobertos ({reposQuery.data?.length ?? 0})
            </CardTitle>
            <CardDescription className="text-xs">
              Repositórios Git encontrados em <span className="font-mono">{appsRoot}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {reposQuery.isError ? (
              <QueryErrorCard
                error={reposQuery.error}
                title="Erro ao listar repositórios Git"
                onRetry={() => void reposQuery.refetch()}
                isRetrying={reposQuery.isFetching}
              />
            ) : reposQuery.isLoading ? (
              <Skeleton className="h-48 w-full" />
            ) : !reposQuery.data?.length ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                Nenhum repositório Git encontrado.
              </p>
            ) : (
              reposQuery.data.map((repo) => {
                const isRepoBusy = busyRepo === repo.name;
                return (
                  <div
                    key={repo.name}
                    className={`space-y-2 rounded-lg border p-3 transition-colors ${
                      selectedRepo === repo.name ? 'border-primary bg-primary/5' : 'hover:bg-muted/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedRepo(repo.name)}
                        className="flex items-center gap-2 font-mono text-sm font-semibold hover:text-primary"
                      >
                        <span>{repo.relativePath}</span>
                        {repo.isSelfPanel && <Badge variant="info">Painel</Badge>}
                      </button>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {repo.branch}
                        </Badge>
                        {repo.behind > 0 && (
                          <Badge variant="warning" className="font-mono text-[10px]">
                            ↓{repo.behind}
                          </Badge>
                        )}
                        {repo.ahead > 0 && (
                          <Badge variant="info" className="font-mono text-[10px]">
                            ↑{repo.ahead}
                          </Badge>
                        )}
                        {repo.dirtyCount > 0 && (
                          <Badge variant="secondary" className="font-mono text-[10px]">
                            {repo.dirtyCount} mod.
                          </Badge>
                        )}
                      </div>
                    </div>
                    {repo.lastCommit && (
                      <div className="truncate font-mono text-[11px] text-muted-foreground">
                        {repo.lastCommit.shortHash} · {repo.lastCommit.subject}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={isRepoBusy}
                        onClick={() => fetchRepoMutation.mutate(repo.name)}
                      >
                        <RefreshCw className={`h-3 w-3 ${isRepoBusy && fetchRepoMutation.isPending ? 'animate-spin' : ''}`} /> Fetch
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={isRepoBusy}
                        onClick={() => pullRepoMutation.mutate(repo.name)}
                      >
                        <ArrowDownToLine className="h-3 w-3" /> Pull (PIN)
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => setSelectedRepo(repo.name)}
                      >
                        Detalhes / Diff
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <GitCommitHorizontal className="h-4 w-4" />
              {selectedRepo ? `Detalhes: ${selectedRepo}` : 'Selecione um Repositório'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!selectedRepo ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                Clique em qualquer repositório à esquerda para trocar de branch, ver histórico de commits e diff local.
              </p>
            ) : repoDetailsQuery.isLoading ? (
              <Skeleton className="h-56 w-full" />
            ) : !repoDetailsQuery.data ? (
              <p className="py-8 text-center text-xs text-destructive">Erro ao carregar detalhes do repositório.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">Trocar Branch (PIN):</span>
                  <select
                    value={repoDetailsQuery.data.repo.branch}
                    disabled={checkoutMutation.isPending}
                    onChange={(e) => {
                      const nextBranch = e.target.value;
                      if (nextBranch && nextBranch !== repoDetailsQuery.data?.repo.branch) {
                        checkoutMutation.mutate({ name: selectedRepo, branch: nextBranch });
                      }
                    }}
                    className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
                  >
                    {repoDetailsQuery.data.branches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-muted-foreground">Últimos Commits</div>
                  <div className="max-h-56 space-y-1 overflow-auto font-mono text-xs">
                    {repoDetailsQuery.data.commits.map((c) => (
                      <div key={c.hash} className="rounded border px-2.5 py-1.5">
                        <span className="font-semibold text-primary">{c.shortHash}</span> {c.subject}
                        <div className="text-[10px] text-muted-foreground">
                          {c.author} · {formatDateTime(c.date)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {repoDetailsQuery.data.diff && (
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-muted-foreground">Diff Local (git diff)</div>
                    <pre className="max-h-56 overflow-auto rounded-lg border bg-zinc-950 p-2.5 font-mono text-[11px] leading-relaxed">
                      {repoDetailsQuery.data.diff.split('\n').map((line, i) => (
                        <div
                          key={i}
                          className={
                            line.startsWith('+++') || line.startsWith('---')
                              ? 'text-zinc-400'
                              : line.startsWith('+')
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : line.startsWith('-')
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : line.startsWith('@@')
                                    ? 'text-sky-400'
                                    : 'text-zinc-200'
                          }
                        >
                          {line || ' '}
                        </div>
                      ))}
                    </pre>
                  </div>
                )}
              </>
            )}

            {lastGitOutput && (
              <div className="space-y-1">
                <div className="text-xs font-semibold text-muted-foreground">Última Saída Git</div>
                <pre className="max-h-40 overflow-auto rounded-lg border bg-zinc-950 p-2.5 font-mono text-[11px] text-emerald-300">
                  {lastGitOutput}
                </pre>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <DeployWebhooksSection repos={reposQuery.data ?? []} />
    </div>
  );
}
