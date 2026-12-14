import { useState } from 'react';
import { yaml as yamlLang } from '@codemirror/lang-yaml';
import { oneDark } from '@codemirror/theme-one-dark';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import CodeMirror from '@uiw/react-codemirror';
import {
  Download,
  Layers,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { DockerStackAction } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { dockerApi } from '../api/docker.api';
import { DockerUnavailableCard } from '../components/DockerUnavailableCard';

const YAML_EXTENSIONS = [yamlLang()];

const STARTER_COMPOSE = `services:
  app:
    image: nginx:alpine
    restart: unless-stopped
    ports:
      - "8080:80"
`;

export function DockerStacksPage() {
  const qc = useQueryClient();
  const { theme } = useTheme();
  const confirm = useConfirm();

  const [stackName, setStackName] = useState('');
  const [composeYaml, setComposeYaml] = useState(STARTER_COMPOSE);
  const [envContent, setEnvContent] = useState('');
  const [lastOutput, setLastOutput] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: queryKeys.docker.overview,
    queryFn: dockerApi.getOverview,
  });

  const stacksQuery = useQuery({
    queryKey: queryKeys.docker.stacks,
    queryFn: dockerApi.getStacks,
    refetchInterval: 15_000,
  });

  const templatesQuery = useQuery({
    queryKey: queryKeys.docker.templates,
    queryFn: dockerApi.getTemplates,
    staleTime: 60_000,
  });

  const deleteStackMutation = useMutation({
    mutationFn: (name: string) => dockerApi.deleteStack(name),
    onSuccess: (_, name) => {
      toast.success(`Stack "${name}" removida.`);
      if (stackName === name) {
        setStackName('');
        setComposeYaml(STARTER_COMPOSE);
        setEnvContent('');
      }
      void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.stacks });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.containers });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao excluir stack.'),
  });

  const loadFilesMutation = useMutation({
    mutationFn: (name: string) => dockerApi.getStackFiles(name),
    onSuccess: (res) => {
      setStackName(res.name);
      setComposeYaml(res.composeYaml);
      setEnvContent(res.envContent);
      toast.success(`Stack "${res.name}" carregada no editor.`);
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao carregar stack.'),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      dockerApi.saveStack({
        name: stackName.trim(),
        composeYaml,
        envContent,
      }),
    onSuccess: (res) => {
      toast.success(`Stack "${res.name}" salva em disco (${res.composeFile}).`);
      void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.stacks });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar stack.'),
  });

  const actionMutation = useMutation({
    mutationFn: ({ name, action }: { name: string; action: DockerStackAction }) =>
      dockerApi.stackAction(name, action),
    onSuccess: (res, { name, action }) => {
      setLastOutput(res.output);
      toast.success(`docker compose ${action} concluído em "${name}".`);
      void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.stacks });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.containers });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.images });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.volumes });
      void qc.invalidateQueries({ queryKey: queryKeys.docker.networks });
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no Docker Compose.'),
  });

  const available = Boolean(overviewQuery.data?.available);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Docker Compose Stacks"
        description="Descubra, crie e opere stacks docker-compose.yml + .env com validação YAML segura (CORE_SCHEMA) e execução sem shell."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setStackName('');
                setComposeYaml(STARTER_COMPOSE);
                setEnvContent('');
                setLastOutput(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Nova Stack
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="Atualizar stacks Docker"
              onClick={() => {
                void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
                void qc.invalidateQueries({ queryKey: queryKeys.docker.stacks });
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {overviewQuery.isError ? (
        <QueryErrorCard
          error={overviewQuery.error}
          title="Erro ao consultar Docker Engine"
          onRetry={() => void overviewQuery.refetch()}
          isRetrying={overviewQuery.isFetching}
        />
      ) : (
        !overviewQuery.isLoading && !available && <DockerUnavailableCard overview={overviewQuery.data} />
      )}

      {/* Catálogo de Templates 1-Clique */}
      {templatesQuery.data && templatesQuery.data.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-primary" /> Templates 1-Clique (App Catalog)
            </CardTitle>
            <CardDescription className="text-xs">
              Clique para preencher automaticamente <code>compose.yml</code> e <code>.env</code> no editor abaixo.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {templatesQuery.data.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setStackName(tpl.defaultStackName);
                    setComposeYaml(tpl.composeYaml);
                    setEnvContent(tpl.defaultEnv);
                    setLastOutput(null);
                    toast.success(`Template "${tpl.name}" carregado. Revise a senha no .env e salve!`);
                  }}
                  className="flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-colors hover:border-primary hover:bg-muted/40"
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="font-mono text-xs font-semibold">{tpl.name}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {tpl.category}
                    </Badge>
                  </div>
                  <p className="line-clamp-2 text-[11px] text-muted-foreground">{tpl.description}</p>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
        {/* Lista de Stacks */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Layers className="h-4 w-4 text-primary" /> Stacks Descobertas ({stacksQuery.data?.length ?? 0})
            </CardTitle>
            <CardDescription className="text-xs">
              Projetos Compose detectados em <code>/aplicacoes</code> e no Docker Engine.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {stacksQuery.isError ? (
              <QueryErrorCard
                error={stacksQuery.error}
                title="Erro ao listar stacks Compose"
                onRetry={() => void stacksQuery.refetch()}
                isRetrying={stacksQuery.isFetching}
              />
            ) : stacksQuery.isLoading ? (
              <Skeleton className="h-48 w-full" />
            ) : !stacksQuery.data?.length ? (
              <p className="py-10 text-center text-xs text-muted-foreground">
                Nenhuma stack Compose encontrada ainda. Crie uma ao lado.
              </p>
            ) : (
              stacksQuery.data.map((st) => (
                <div key={st.name} className="space-y-2 rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!st.editable}
                      onClick={() => loadFilesMutation.mutate(st.name)}
                      className="truncate text-left font-mono text-sm font-semibold hover:text-primary disabled:cursor-default"
                    >
                      {st.name}
                    </button>
                    <Badge
                      variant={
                        st.status === 'running'
                          ? 'success'
                          : st.status === 'partial'
                            ? 'warning'
                            : 'secondary'
                      }
                      className="font-mono text-[10px]"
                    >
                      {st.runningServices}/{st.totalServices} up
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {st.services.map((svc) => (
                      <Badge key={svc} variant="outline" className="font-mono text-[10px]">
                        {svc}
                      </Badge>
                    ))}
                  </div>
                  {st.editable && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={!available || actionMutation.isPending}
                        onClick={() => actionMutation.mutate({ name: st.name, action: 'up' })}
                      >
                        <Play className="h-3 w-3 text-emerald-500" /> Up
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={!available || actionMutation.isPending}
                        onClick={() => actionMutation.mutate({ name: st.name, action: 'pull' })}
                      >
                        <Download className="h-3 w-3" /> Pull
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        disabled={!available || actionMutation.isPending}
                        onClick={() => actionMutation.mutate({ name: st.name, action: 'restart' })}
                      >
                        <RotateCw className="h-3 w-3" /> Restart
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs text-rose-500"
                        disabled={!available || actionMutation.isPending}
                        onClick={async () => {
                          if (await confirm(`Executar docker compose down na stack "${st.name}"?`)) {
                            actionMutation.mutate({ name: st.name, action: 'down' });
                          }
                        }}
                      >
                        <Square className="h-3 w-3" /> Down
                      </Button>
                      {st.dirPath?.includes('docker-stacks') && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-500"
                          title="Excluir arquivos da Stack (PIN)"
                          disabled={deleteStackMutation.isPending}
                          onClick={async () => {
                            if (
                              await confirm({
                                title: `Excluir stack "${st.name}"?`,
                                description:
                                  'Os containers serão derrubados e o diretório em docker-stacks/ será removido permanentemente.',
                                confirmLabel: 'Excluir Stack',
                                requireTypedText: st.name,
                              })
                            ) {
                              deleteStackMutation.mutate(st.name);
                            }
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Editor Compose + .env */}
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-[160px] flex-1">
                <Input
                  value={stackName}
                  onChange={(e) => setStackName(e.target.value)}
                  placeholder="nome-da-stack (ex: postgres-dev)"
                  aria-label="Nome da stack Compose"
                  className="h-8 font-mono text-xs"
                />
              </div>
              <Button
                size="sm"
                disabled={!stackName.trim() || composeYaml.trim().length < 10 || saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                <Save className="h-3.5 w-3.5" /> Salvar Stack (PIN)
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-hidden rounded-md border">
              <CodeMirror
                value={composeYaml}
                height="320px"
                theme={theme === 'dark' ? oneDark : 'light'}
                extensions={YAML_EXTENSIONS}
                onChange={setComposeYaml}
                className="text-xs"
              />
            </div>

            <div className="space-y-1">
              <label className="font-mono text-xs text-muted-foreground">
                Variáveis .env (salvo em chmod 0600, opcional)
              </label>
              <textarea
                value={envContent}
                onChange={(e) => setEnvContent(e.target.value)}
                rows={4}
                placeholder={'POSTGRES_DB=app\nPORT=8080'}
                className="w-full rounded-md border border-input bg-background p-2.5 font-mono text-xs"
              />
            </div>

            {lastOutput && (
              <pre className="max-h-40 overflow-auto rounded-md border bg-zinc-950 p-3 font-mono text-[11px] text-zinc-200">
                {lastOutput}
              </pre>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
