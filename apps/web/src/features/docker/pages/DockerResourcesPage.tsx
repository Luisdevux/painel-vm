import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Container,
  Download,
  HardDrive,
  KeyRound,
  Lock,
  Network,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { DockerPruneTarget } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { formatBytes, formatDateTime } from '@/core/utils/format';
import { dockerApi } from '../api/docker.api';
import { DockerUnavailableCard } from '../components/DockerUnavailableCard';

export function DockerResourcesPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [pullRef, setPullRef] = useState('');
  const [volName, setVolName] = useState('');
  const [netName, setNetName] = useState('');
  const [netDriver, setNetDriver] = useState<'bridge' | 'overlay' | 'macvlan' | 'ipvlan'>('bridge');
  const [netInternal, setNetInternal] = useState(false);

  // Registry Login
  const [regServer, setRegServer] = useState('ghcr.io');
  const [regUser, setRegUser] = useState('');
  const [regPass, setRegPass] = useState('');

  const overviewQuery = useQuery({
    queryKey: queryKeys.docker.overview,
    queryFn: dockerApi.getOverview,
  });

  const available = Boolean(overviewQuery.data?.available);

  const imagesQuery = useQuery({
    queryKey: queryKeys.docker.images,
    queryFn: dockerApi.getImages,
    enabled: available,
  });

  const volumesQuery = useQuery({
    queryKey: queryKeys.docker.volumes,
    queryFn: dockerApi.getVolumes,
    enabled: available,
  });

  const networksQuery = useQuery({
    queryKey: queryKeys.docker.networks,
    queryFn: dockerApi.getNetworks,
    enabled: available,
  });

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.docker.overview });
    void qc.invalidateQueries({ queryKey: queryKeys.docker.containers });
    void qc.invalidateQueries({ queryKey: queryKeys.docker.images });
    void qc.invalidateQueries({ queryKey: queryKeys.docker.volumes });
    void qc.invalidateQueries({ queryKey: queryKeys.docker.networks });
  };

  const pullMutation = useMutation({
    mutationFn: () => dockerApi.pullImage(pullRef.trim()),
    onSuccess: (res) => {
      toast.success(`Imagem ${res.image} baixada com sucesso.`);
      setPullRef('');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao baixar imagem.'),
  });

  const removeImageMutation = useMutation({
    mutationFn: (id: string) => dockerApi.removeImage(id, false),
    onSuccess: () => {
      toast.success('Imagem removida.');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover imagem.'),
  });

  const createVolMutation = useMutation({
    mutationFn: () => dockerApi.createVolume({ name: volName.trim(), driver: 'local' }),
    onSuccess: (v) => {
      toast.success(`Volume ${v.name} criado.`);
      setVolName('');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar volume.'),
  });

  const removeVolMutation = useMutation({
    mutationFn: (name: string) => dockerApi.removeVolume(name),
    onSuccess: (_, name) => {
      toast.success(`Volume ${name} removido.`);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover volume.'),
  });

  const createNetMutation = useMutation({
    mutationFn: () =>
      dockerApi.createNetwork({
        name: netName.trim(),
        driver: netDriver,
        internal: netInternal,
      }),
    onSuccess: (n) => {
      toast.success(`Rede ${n.name} criada.`);
      setNetName('');
      setNetInternal(false);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar rede.'),
  });

  const removeNetMutation = useMutation({
    mutationFn: (id: string) => dockerApi.removeNetwork(id),
    onSuccess: () => {
      toast.success('Rede removida.');
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover rede.'),
  });

  const pruneMutation = useMutation({
    mutationFn: (target: DockerPruneTarget) => dockerApi.prune(target),
    onSuccess: (res) => {
      toast.success(`Limpeza concluída (${formatBytes(res.reclaimedBytes)} liberados). ${res.messages.join(' · ')}`);
      refreshAll();
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro no prune.'),
  });

  const registryLoginMutation = useMutation({
    mutationFn: () =>
      dockerApi.registryLogin({
        server: regServer.trim(),
        username: regUser.trim(),
        password: regPass,
      }),
    onSuccess: (res) => {
      toast.success(res.message);
      setRegPass('');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Falha na autenticação do registry.'),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Docker Imagens, Volumes & Redes"
        description="Pull e limpeza de imagens Docker, gestão de volumes persistentes e redes isoladas."
        actions={
          <div className="flex items-center gap-2">
            {available && (
              <Button
                size="sm"
                variant="outline"
                disabled={pruneMutation.isPending}
                onClick={async () => {
                  if (await confirm('Executar System Prune (containers parados, imagens dangling, volumes e redes sem uso)?')) {
                    pruneMutation.mutate('all');
                  }
                }}
              >
                <Sparkles className="h-3.5 w-3.5" /> System Prune (PIN)
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={refreshAll}>
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </div>
        }
      />

      {overviewQuery.isLoading ? (
        <Skeleton className="h-44 w-full" />
      ) : !available ? (
        <DockerUnavailableCard overview={overviewQuery.data} />
      ) : (
        <Tabs defaultValue="images" className="space-y-4">
          <TabsList>
            <TabsTrigger value="images" className="gap-1.5">
              <Container className="h-3.5 w-3.5" /> Imagens ({imagesQuery.data?.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="volumes" className="gap-1.5">
              <HardDrive className="h-3.5 w-3.5" /> Volumes ({volumesQuery.data?.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="networks" className="gap-1.5">
              <Network className="h-3.5 w-3.5" /> Redes ({networksQuery.data?.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="registries" className="gap-1.5">
              <KeyRound className="h-3.5 w-3.5" /> Registries Privados
            </TabsTrigger>
          </TabsList>

          {/* IMAGENS */}
          <TabsContent value="images" className="space-y-3">
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (pullRef.trim()) pullMutation.mutate();
              }}
            >
              <Input
                value={pullRef}
                onChange={(e) => setPullRef(e.target.value)}
                placeholder="Ex: nginx:alpine ou postgres:16-alpine"
                className="max-w-md font-mono text-xs"
              />
              <Button size="sm" type="submit" disabled={!pullRef.trim() || pullMutation.isPending}>
                <Download className="h-3.5 w-3.5" /> {pullMutation.isPending ? 'Baixando...' : 'Pull Imagem (PIN)'}
              </Button>
              <Button
                size="sm"
                type="button"
                variant="outline"
                disabled={pruneMutation.isPending}
                onClick={async () => {
                  if (await confirm('Remover todas as imagens Docker não utilizadas (dangling)?')) {
                    pruneMutation.mutate('images');
                  }
                }}
              >
                <Sparkles className="h-3.5 w-3.5" /> Prune Dangling
              </Button>
            </form>

            <Card>
              <CardContent className="p-0">
                {imagesQuery.isLoading ? (
                  <div className="p-5">
                    <Skeleton className="h-48 w-full" />
                  </div>
                ) : !(imagesQuery.data ?? []).length ? (
                  <p className="py-12 text-center text-sm text-muted-foreground">
                    Nenhuma imagem Docker encontrada.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 font-mono uppercase tracking-wider text-muted-foreground">
                          <th className="px-4 py-2.5">Repositório / Tags</th>
                          <th className="px-4 py-2.5">ID</th>
                          <th className="px-4 py-2.5">Tamanho</th>
                          <th className="px-4 py-2.5">Criada em</th>
                          <th className="px-4 py-2.5 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y font-mono tabular-nums">
                        {(imagesQuery.data ?? []).map((img) => (
                          <tr key={img.id} className="hover:bg-muted/30">
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap gap-1">
                                {img.repoTags.map((t) => (
                                  <Badge key={t} variant={img.dangling ? 'warning' : 'secondary'}>
                                    {t}
                                  </Badge>
                                ))}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-muted-foreground">{img.shortId}</td>
                            <td className="whitespace-nowrap px-4 py-2.5">{formatBytes(img.sizeBytes)}</td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                              {formatDateTime(img.createdAt)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-rose-500"
                                disabled={removeImageMutation.isPending}
                                onClick={async () => {
                                  if (await confirm(`Remover imagem ${img.repoTags[0] ?? img.shortId}?`)) {
                                    removeImageMutation.mutate(img.id);
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* VOLUMES */}
          <TabsContent value="volumes" className="space-y-3">
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (volName.trim()) createVolMutation.mutate();
              }}
            >
              <Input
                value={volName}
                onChange={(e) => setVolName(e.target.value)}
                placeholder="nome-do-volume"
                className="max-w-xs font-mono text-xs"
              />
              <Button size="sm" type="submit" disabled={!volName.trim() || createVolMutation.isPending}>
                <Plus className="h-3.5 w-3.5" /> Criar Volume (PIN)
              </Button>
              <Button
                size="sm"
                type="button"
                variant="outline"
                disabled={pruneMutation.isPending}
                onClick={async () => {
                  if (
                    await confirm(
                      'ATENÇÃO: remover permanentemente todos os volumes Docker órfãos (não montados por containers)?',
                    )
                  ) {
                    pruneMutation.mutate('volumes');
                  }
                }}
              >
                <Sparkles className="h-3.5 w-3.5" /> Prune Órfãos
              </Button>
            </form>

            <Card>
              <CardContent className="p-0">
                {volumesQuery.isLoading ? (
                  <div className="p-5">
                    <Skeleton className="h-40 w-full" />
                  </div>
                ) : !(volumesQuery.data ?? []).length ? (
                  <p className="py-12 text-center text-sm text-muted-foreground">
                    Nenhum volume Docker encontrado.
                  </p>
                ) : (
                  <div className="divide-y font-mono text-xs">
                    {(volumesQuery.data ?? []).map((v) => (
                      <div key={v.name} className="flex items-center justify-between gap-2 px-4 py-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold">{v.name}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {v.driver}
                            </Badge>
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground">{v.mountpoint}</div>
                        </div>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-500"
                          disabled={removeVolMutation.isPending}
                          onClick={async () => {
                            if (
                              await confirm({
                                title: `Excluir volume "${v.name}"?`,
                                description: 'Os dados persistidos neste volume serão apagados permanentemente.',
                                confirmLabel: 'Excluir Volume',
                                requireTypedText: v.name,
                              })
                            ) {
                              removeVolMutation.mutate(v.name);
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* REDES */}
          <TabsContent value="networks" className="space-y-3">
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (netName.trim()) createNetMutation.mutate();
              }}
            >
              <Input
                value={netName}
                onChange={(e) => setNetName(e.target.value)}
                placeholder="nome-da-rede"
                className="max-w-xs font-mono text-xs"
              />
              <select
                value={netDriver}
                onChange={(e) => setNetDriver(e.target.value as typeof netDriver)}
                className="h-9 rounded-md border border-input bg-background px-2.5 font-mono text-xs"
              >
                <option value="bridge">bridge</option>
                <option value="overlay">overlay</option>
                <option value="macvlan">macvlan</option>
                <option value="ipvlan">ipvlan</option>
              </select>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs">
                <Switch checked={netInternal} onCheckedChange={setNetInternal} />
                <span>Interna</span>
              </label>
              <Button size="sm" type="submit" disabled={!netName.trim() || createNetMutation.isPending}>
                <Plus className="h-3.5 w-3.5" /> Criar Rede (PIN)
              </Button>
            </form>

            <Card>
              <CardContent className="p-0">
                {networksQuery.isLoading ? (
                  <div className="p-5">
                    <Skeleton className="h-40 w-full" />
                  </div>
                ) : !(networksQuery.data ?? []).length ? (
                  <p className="py-12 text-center text-sm text-muted-foreground">
                    Nenhuma rede Docker encontrada.
                  </p>
                ) : (
                  <div className="divide-y font-mono text-xs">
                    {(networksQuery.data ?? []).map((n) => (
                      <div key={n.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{n.name}</span>
                            <Badge variant="outline" className="text-[10px]">
                              {n.driver}
                            </Badge>
                            {n.isSystem && (
                              <Badge variant="secondary" className="gap-1 text-[10px]">
                                <Lock className="h-2.5 w-2.5" /> Sistema
                              </Badge>
                            )}
                            {n.internal && <Badge variant="warning">Interna</Badge>}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Subnet: {n.subnet ?? '—'} · GW: {n.gateway ?? '—'} · Containers: {n.containersCount}
                          </div>
                        </div>
                        {!n.isSystem && (
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-rose-500"
                            disabled={removeNetMutation.isPending}
                            onClick={async () => {
                              if (await confirm(`Remover rede Docker "${n.name}"?`)) {
                                removeNetMutation.mutate(n.id);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* REGISTRIES PRIVADOS */}
          <TabsContent value="registries">
            <Card className="max-w-xl">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <KeyRound className="h-4 w-4 text-primary" /> Login em Registry Privado (Docker Engine)
                </CardTitle>
                <CardDescription className="text-xs">
                  Autentique o Docker Engine em Docker Hub, GitHub Container Registry (ghcr.io), GitLab Registry ou
                  registry privado para pull de imagens privadas (PIN).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  className="space-y-3 text-xs"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (regServer.trim() && regUser.trim() && regPass) registryLoginMutation.mutate();
                  }}
                >
                  <div className="space-y-1">
                    <label className="font-medium text-muted-foreground">Servidor</label>
                    <div className="flex flex-wrap gap-1.5 pb-1">
                      {['ghcr.io', 'https://index.docker.io/v1/', 'registry.gitlab.com'].map((preset) => (
                        <Button
                          key={preset}
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 font-mono text-[11px]"
                          onClick={() => setRegServer(preset)}
                        >
                          {preset}
                        </Button>
                      ))}
                    </div>
                    <Input
                      value={regServer}
                      onChange={(e) => setRegServer(e.target.value)}
                      placeholder="ghcr.io"
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label className="font-medium text-muted-foreground">Usuário</label>
                      <Input
                        value={regUser}
                        onChange={(e) => setRegUser(e.target.value)}
                        placeholder="usuario"
                        className="font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-medium text-muted-foreground">Personal Access Token / Senha</label>
                      <Input
                        type="password"
                        value={regPass}
                        onChange={(e) => setRegPass(e.target.value)}
                        placeholder="ghp_... / dckr_pat_..."
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!regServer.trim() || !regUser.trim() || !regPass || registryLoginMutation.isPending}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    {registryLoginMutation.isPending ? 'Autenticando...' : 'Autenticar Registry (PIN)'}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
