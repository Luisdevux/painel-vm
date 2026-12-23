import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Copy,
  ExternalLink,
  Eye,
  Globe,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  GarageBucket,
  GarageKey,
  GarageKeySecret,
  GarageOverview,
  GaragePermissions,
  GarageServer,
} from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DetailSection } from '@/components/ui/details';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Stat, StatGrid } from '@/components/ui/stat';
import { Switch } from '@/components/ui/switch';
import { SwitchField } from '@/components/ui/switch-field';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { formatBytes } from '@/core/utils/format';
import { garageServerApi, type GarageServerApi } from '../api/garage.api';
import { toastBucketCreated } from '../lib/bucket-created';

const GIB = 1024 ** 3;
const NO_PERMISSIONS: GaragePermissions = { read: false, write: false, owner: false };
const PERMISSION_LABELS: Array<[keyof GaragePermissions, string]> = [
  ['read', 'Leitura'],
  ['write', 'Escrita'],
  ['owner', 'Dono'],
];

type Run = <T>(action: () => Promise<T>, success?: string) => Promise<T | undefined>;

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copiado.`);
  } catch {
    toast.error('Não foi possível copiar.');
  }
}

export function GarageAdminPanel({
  server,
  onOpenFiles,
}: {
  server: GarageServer;
  onOpenFiles: (connectionId: string) => void;
}) {
  const qc = useQueryClient();
  const api = useMemo(() => garageServerApi(server.id), [server.id]);
  const overviewKey = queryKeys.garage.overview(server.id);
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [newBucket, setNewBucket] = useState<string | null>(null);
  const [managedId, setManagedId] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<{ id: string; subdomain: string } | null>(null);
  const [keyForm, setKeyForm] = useState<{ id?: string; name: string; canCreate: boolean } | null>(null);
  const [secret, setSecret] = useState<GarageKeySecret | null>(null);

  const overview = useQuery({
    queryKey: overviewKey,
    queryFn: api.overview,
    staleTime: 15_000,
  });

  const run: Run = async (action, success) => {
    setBusy(true);
    try {
      const result = await action();
      if (success) toast.success(success);
      return result;
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao falar com o Garage.');
      return undefined;
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: overviewKey });
    }
  };

  if (overview.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!overview.data) {
    return (
      <QueryErrorCard
        error={overview.error}
        title={`Erro ao carregar "${server.name}"`}
        onRetry={() => void overview.refetch()}
        isRetrying={overview.isFetching}
      />
    );
  }

  const data = overview.data;
  const managed = data.buckets.find((b) => b.id === managedId) ?? null;
  const publishTarget = data.buckets.find((b) => b.id === publishing?.id) ?? null;

  const submitBucket = async () => {
    const name = newBucket?.trim();
    if (!name) return;
    const created = await run(() => api.createBucket(name));
    if (created) {
      setNewBucket(null);
      toastBucketCreated(name, created.connected);
      void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
    }
  };

  const openFiles = async (bucket: GarageBucket) => {
    if (bucket.panelConnectionId) {
      onOpenFiles(bucket.panelConnectionId);
      return;
    }
    const ok = await confirm({
      title: `Abrir os arquivos de "${bucket.name}" no painel?`,
      description:
        'Na primeira vez, o painel cria uma chave exclusiva com leitura e escrita neste bucket e guarda no cofre.',
      confirmLabel: 'Continuar (PIN)',
      variant: 'default',
    });
    if (!ok) return;
    const conn = await run(() => api.connect(bucket.id, false), 'Bucket conectado ao painel.');
    if (conn) {
      await qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
      onOpenFiles(conn.id);
    }
  };

  const submitPublish = async () => {
    if (!publishing) return;
    const { id, subdomain } = publishing;
    const result = await run(() => api.publish(id, subdomain.trim()));
    void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
    if (result) {
      setPublishing(null);
      toast.success(`Bucket público em ${result.url}. O endereço pode levar alguns minutos para abrir.`);
    }
  };

  const unpublish = async (bucket: GarageBucket) => {
    const ok = await confirm({
      title: `Tornar "${bucket.name}" privado?`,
      description:
        'Os links públicos param de funcionar, inclusive nas aplicações que usam o endereço. Os arquivos continuam no bucket.',
      confirmLabel: 'Tornar privado (PIN)',
    });
    if (!ok) return;
    await run(() => api.unpublish(bucket.id), 'Bucket privado. Endereço público removido.');
    void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
  };

  const removeBucket = async (bucket: GarageBucket) => {
    const ok = await confirm({
      title: `Excluir o bucket "${bucket.name}"?`,
      description: 'A exclusão é permanente e só funciona com o bucket vazio.',
      confirmLabel: 'Excluir (PIN)',
      requireTypedText: bucket.name,
    });
    if (!ok) return;
    await run(() => api.deleteBucket(bucket.id), 'Bucket excluído.');
    void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
  };

  const submitKey = async () => {
    if (!keyForm?.name.trim()) return;
    const { id, canCreate } = keyForm;
    const name = keyForm.name.trim();
    if (id) {
      const ok = await run(
        () => api.updateKey(id, { name, canCreateBuckets: canCreate }),
        'Chave atualizada.',
      );
      if (ok) setKeyForm(null);
      return;
    }
    const created = await run(() => api.createKey(name, canCreate), 'Chave criada.');
    if (created) {
      setKeyForm(null);
      setSecret(created);
    }
  };

  const reveal = async (key: GarageKey) => {
    const result = await run(() => api.revealSecret(key.accessKeyId));
    if (result) setSecret(result);
  };

  const removeKey = async (key: GarageKey) => {
    const usage = key.panelConnections.length
      ? `\n\nConexões do painel que vão parar: ${key.panelConnections.join(', ')}.`
      : '';
    const ok = await confirm({
      title: `Excluir a chave "${key.name}"?`,
      description: `Tudo que usa esta chave perde o acesso na hora. Não dá para desfazer.${usage}`,
      confirmLabel: 'Excluir (PIN)',
      requireTypedText: key.name,
    });
    if (ok) await run(() => api.deleteKey(key.accessKeyId), 'Chave excluída.');
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <StatGrid className="flex-1">
          <Stat
            label="Estado"
            value={
              <span className={cn(data.status !== 'healthy' && 'text-rose-600 dark:text-rose-400')}>
                {data.status === 'healthy' ? 'Saudável' : data.status}
              </span>
            }
            hint={`Garage ${data.version}`}
          />
          <Stat label="Nós no ar" value={`${data.nodesUp}/${data.nodesTotal}`} />
          <Stat
            label="Em uso"
            value={formatBytes(data.usedBytes)}
            hint={data.capacityBytes > 0 ? `de ${formatBytes(data.capacityBytes)}` : undefined}
          />
        </StatGrid>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Atualizar Garage"
          title="Atualizar"
          onClick={() => void overview.refetch()}
        >
          <RefreshCw className={overview.isFetching ? 'animate-spin' : undefined} />
        </Button>
      </div>

      <Tabs defaultValue="buckets">
        <TabsList>
          <TabsTrigger value="buckets">Buckets ({data.buckets.length})</TabsTrigger>
          <TabsTrigger value="keys">Chaves ({data.keys.length})</TabsTrigger>
          <TabsTrigger value="apps">Usar nas aplicações</TabsTrigger>
        </TabsList>

        <TabsContent value="buckets" className="mt-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
              <CardTitle className="text-base">Buckets</CardTitle>
              <Button size="sm" variant="outline" onClick={() => setNewBucket('')}>
                <Plus className="h-3.5 w-3.5" /> Novo bucket
              </Button>
            </CardHeader>
            <CardContent className="pt-0">
              {data.buckets.length === 0 && (
                <p className="py-4 text-xs text-muted-foreground">Nenhum bucket criado.</p>
              )}
              {data.buckets.map((b) => (
                <BucketRow
                  key={b.id}
                  bucket={b}
                  busy={busy}
                  publishBlockedReason={data.publishBlockedReason}
                  onOpen={() => void openFiles(b)}
                  onPublish={() =>
                    setPublishing({
                      id: b.id,
                      subdomain: b.name.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, ''),
                    })
                  }
                  onUnpublish={() => void unpublish(b)}
                  onManage={() => setManagedId(b.id)}
                  onDelete={() => void removeBucket(b)}
                />
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="keys" className="mt-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2 pb-3">
              <CardTitle className="text-base">Chaves de acesso</CardTitle>
              <Button size="sm" variant="outline" onClick={() => setKeyForm({ name: '', canCreate: false })}>
                <Plus className="h-3.5 w-3.5" /> Nova chave
              </Button>
            </CardHeader>
            <CardContent className="pt-0">
              {data.keys.length === 0 && (
                <p className="py-4 text-xs text-muted-foreground">Nenhuma chave criada.</p>
              )}
              {data.keys.map((k) => {
                const used = data.buckets.filter((b) =>
                  b.keys.some((bk) => bk.accessKeyId === k.accessKeyId),
                );
                return (
                  <div key={k.accessKeyId} className="flex items-start gap-3 border-b py-3 last:border-b-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="break-all text-sm font-medium">{k.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {k.panelConnections.length > 0 && 'usada pelo painel'}
                          {k.panelConnections.length > 0 && k.canCreateBuckets && ' · '}
                          {k.canCreateBuckets && 'cria buckets'}
                        </span>
                      </div>
                      <code className="mt-0.5 block break-all font-mono text-xs text-muted-foreground">
                        {k.accessKeyId}
                      </code>
                      <div className="mt-0.5 break-words text-xs text-muted-foreground">
                        {used.length
                          ? `Buckets: ${used.map((b) => b.name).join(', ')}`
                          : 'Sem acesso a buckets'}
                      </div>
                    </div>
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-muted-foreground"
                          aria-label={`Ações da chave ${k.name}`}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-56">
                        <DropdownMenuItem disabled={busy} onSelect={() => void reveal(k)}>
                          <Eye className="h-4 w-4" /> Mostrar secret (PIN)
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            setKeyForm({ id: k.accessKeyId, name: k.name, canCreate: k.canCreateBuckets })
                          }
                        >
                          <Pencil className="h-4 w-4" /> Editar
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-rose-600 dark:text-rose-400"
                          disabled={busy}
                          onSelect={() => void removeKey(k)}
                        >
                          <Trash2 className="h-4 w-4" /> Excluir (PIN)
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="apps" className="mt-4">
          <AppSettingsCard data={data} />
        </TabsContent>
      </Tabs>

      <Dialog open={publishing !== null} onOpenChange={(open) => !open && setPublishing(null)}>
        <DialogContent className="max-w-lg">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitPublish();
            }}
          >
            <DialogHeader>
              <DialogTitle className="break-all">Tornar "{publishTarget?.name}" público</DialogTitle>
              <DialogDescription>
                O painel cria o endereço na Cloudflare e libera a leitura sem senha.
              </DialogDescription>
            </DialogHeader>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Endereço</span>
              <span className="flex items-center gap-2">
                <Input
                  value={publishing?.subdomain ?? ''}
                  onChange={(e) =>
                    setPublishing((p) => p && { ...p, subdomain: e.target.value.toLowerCase() })
                  }
                  placeholder="cdn"
                  autoFocus
                />
                <span className="shrink-0 font-mono text-xs">.{data.publishZone}</span>
              </span>
              <span className="block break-all text-xs text-muted-foreground">
                Exemplo: https://{publishing?.subdomain || 'cdn'}.{data.publishZone}/pasta/foto.png
              </span>
            </label>
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Qualquer pessoa com o link poderá abrir <strong>todos</strong> os arquivos deste bucket
              {publishTarget && publishTarget.objects > 0 && ` (${publishTarget.objects} agora)`}, inclusive
              os que você enviar depois. Para arquivos pessoais, use um bucket separado.
            </p>
            <DialogFooter>
              <Button type="submit" size="sm" disabled={busy || !publishing?.subdomain.trim()}>
                {busy ? 'Publicando...' : 'Tornar público (PIN)'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={newBucket !== null} onOpenChange={(open) => !open && setNewBucket(null)}>
        <DialogContent className="max-w-md">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitBucket();
            }}
          >
            <DialogHeader>
              <DialogTitle>Novo bucket</DialogTitle>
              <DialogDescription>
                De 3 a 63 caracteres: letras minúsculas, números, pontos ou hífens. Ele já aparece em
                Arquivos.
              </DialogDescription>
            </DialogHeader>
            <Input
              aria-label="Nome do bucket"
              value={newBucket ?? ''}
              onChange={(e) => setNewBucket(e.target.value)}
              placeholder="meu-bucket"
              autoFocus
            />
            <DialogFooter>
              <Button type="submit" size="sm" disabled={busy || !newBucket?.trim()}>
                Criar (PIN)
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={keyForm !== null} onOpenChange={(open) => !open && setKeyForm(null)}>
        <DialogContent className="max-w-md">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitKey();
            }}
          >
            <DialogHeader>
              <DialogTitle>{keyForm?.id ? 'Editar chave' : 'Nova chave'}</DialogTitle>
              <DialogDescription>
                O acesso a cada bucket é definido depois, em "Permissões, cota e nomes" no menu do bucket.
              </DialogDescription>
            </DialogHeader>
            <Input
              aria-label="Nome da chave"
              value={keyForm?.name ?? ''}
              onChange={(e) => setKeyForm((f) => f && { ...f, name: e.target.value })}
              placeholder="minha-aplicacao"
              autoFocus
            />
            <SwitchField
              label="Pode criar buckets"
              checked={keyForm?.canCreate ?? false}
              onCheckedChange={(canCreate) => setKeyForm((f) => f && { ...f, canCreate })}
            />
            <DialogFooter>
              <Button type="submit" size="sm" disabled={busy || !keyForm?.name.trim()}>
                {keyForm?.id ? 'Salvar (PIN)' : 'Criar (PIN)'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={secret !== null} onOpenChange={(open) => !open && setSecret(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Credenciais de "{secret?.name}"</DialogTitle>
            <DialogDescription>
              Guarde em local seguro. Quem tiver o secret acessa os buckets desta chave.
            </DialogDescription>
          </DialogHeader>
          {secret &&
            (
              [
                ['Access Key ID', secret.accessKeyId],
                ['Secret Access Key', secret.secretAccessKey],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="space-y-1">
                <span className="text-xs text-muted-foreground">{label}</span>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 break-all font-mono text-xs">{value}</code>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground"
                    aria-label={`Copiar ${label}`}
                    onClick={() => void copyText(value, label)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          <DialogFooter>
            <Button size="sm" onClick={() => setSecret(null)}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {managed && (
        <BucketAccessDialog
          key={managed.id}
          api={api}
          bucket={managed}
          keys={data.keys}
          busy={busy}
          run={run}
          onClose={() => setManagedId(null)}
        />
      )}
    </div>
  );
}

function BucketRow({
  bucket,
  busy,
  publishBlockedReason,
  onOpen,
  onPublish,
  onUnpublish,
  onManage,
  onDelete,
}: {
  bucket: GarageBucket;
  busy: boolean;
  publishBlockedReason: string | null;
  onOpen: () => void;
  onPublish: () => void;
  onUnpublish: () => void;
  onManage: () => void;
  onDelete: () => void;
}) {
  const exposed = bucket.websiteAccess || bucket.publicHosts.length > 0;
  const deleteHint =
    bucket.objects > 0
      ? 'Esvazie o bucket antes de excluir'
      : exposed
        ? 'Torne o bucket privado antes de excluir'
        : null;
  const otherNames = bucket.aliases.filter((a) => a !== bucket.name && !bucket.publicHosts.includes(a));

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b py-3 last:border-b-0">
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="break-all font-mono text-sm font-medium">{bucket.name}</span>
          <Badge variant={exposed ? 'warning' : 'secondary'}>
            {!exposed ? 'privado' : bucket.websiteAccess ? 'público' : 'limpeza pendente'}
          </Badge>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {bucket.objects} arquivos{bucket.maxObjects !== null && ` de ${bucket.maxObjects}`} ·{' '}
          {formatBytes(bucket.bytes)}
          {bucket.maxSizeBytes !== null && ` de ${formatBytes(bucket.maxSizeBytes)}`} · {bucket.keys.length}{' '}
          {bucket.keys.length === 1 ? 'chave' : 'chaves'}
          {otherNames.length > 0 && ` · também: ${otherNames.join(', ')}`}
        </div>
        {bucket.websiteAccess &&
          bucket.publicHosts.map((host) => (
            <div key={host} className="flex items-center gap-1">
              <a
                href={`https://${host}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 break-all font-mono text-xs text-muted-foreground hover:text-foreground"
              >
                {host} <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7"
                aria-label={`Copiar endereço de ${bucket.name}`}
                onClick={() => void copyText(`https://${host}`, 'Endereço')}
              >
                <Copy className="h-3 w-3" />
              </Button>
            </div>
          ))}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="sm" variant="outline" disabled={busy} onClick={onOpen}>
          Abrir arquivos
        </Button>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground"
              aria-label={`Mais ações de ${bucket.name}`}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem onSelect={onManage}>
              <Settings2 className="h-4 w-4" /> Permissões, cota e nomes
            </DropdownMenuItem>
            {exposed ? (
              <DropdownMenuItem disabled={busy} onSelect={onUnpublish}>
                <Lock className="h-4 w-4" /> Tornar privado
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem disabled={busy || publishBlockedReason !== null} onSelect={onPublish}>
                <Globe className="h-4 w-4" />
                <span>
                  Tornar público
                  {publishBlockedReason && <span className="block text-xs">{publishBlockedReason}</span>}
                </span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="text-rose-600 dark:text-rose-400"
              disabled={busy || deleteHint !== null}
              onSelect={onDelete}
            >
              <Trash2 className="h-4 w-4" />
              <span>
                Excluir (PIN)
                {deleteHint && <span className="block text-xs">{deleteHint}</span>}
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function AppSettingsCard({ data }: { data: GarageOverview }) {
  const rows: Array<[string, string]> = [
    ...(data.s3PublicEndpoint
      ? ([['Endereço pela internet', data.s3PublicEndpoint]] as Array<[string, string]>)
      : []),
    ['Endereço interno', data.s3Endpoint],
    ['Região', data.region],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Dados de conexão</CardTitle>
        <CardDescription className="text-xs">
          Crie uma chave por aplicação e libere só o bucket dela. O cliente S3 precisa usar path-style
          (forcePathStyle: true).
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center gap-3 border-b py-2 last:border-b-0">
            <span className="w-28 shrink-0 text-xs text-muted-foreground sm:w-48">{label}</span>
            <code className="min-w-0 flex-1 break-all font-mono text-xs">{value}</code>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-muted-foreground"
              aria-label={`Copiar ${label}`}
              onClick={() => void copyText(value, label)}
            >
              <Copy className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function BucketAccessDialog({
  api,
  bucket,
  keys,
  busy,
  run,
  onClose,
}: {
  api: GarageServerApi;
  bucket: GarageBucket;
  keys: GarageKey[];
  busy: boolean;
  run: Run;
  onClose: () => void;
}) {
  const [alias, setAlias] = useState('');
  const [maxGib, setMaxGib] = useState(
    bucket.maxSizeBytes === null ? '' : String(Number((bucket.maxSizeBytes / GIB).toFixed(3))),
  );
  const [maxObjects, setMaxObjects] = useState(bucket.maxObjects === null ? '' : String(bucket.maxObjects));

  const saveQuotas = () => {
    const size = maxGib.trim() ? Math.round(Number(maxGib.replace(',', '.')) * GIB) : null;
    const objects = maxObjects.trim() ? Number(maxObjects) : null;
    const invalid = (n: number | null) => n !== null && (!Number.isSafeInteger(n) || n <= 0);
    if (invalid(size) || invalid(objects)) {
      toast.error('Informe números maiores que zero ou deixe em branco para não limitar.');
      return;
    }
    void run(() => api.setQuotas(bucket.id, { maxSizeBytes: size, maxObjects: objects }), 'Cota salva.');
  };

  const ownNames = bucket.aliases.filter((a) => !bucket.publicHosts.includes(a));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-all">Bucket "{bucket.name}"</DialogTitle>
          <DialogDescription>As alterações valem na hora e pedem PIN.</DialogDescription>
        </DialogHeader>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Permissões por chave</CardTitle>
            <CardDescription className="text-xs">
              Dono também pode mudar as configurações do bucket.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            {keys.length === 0 && (
              <p className="text-xs text-muted-foreground">Crie uma chave primeiro.</p>
            )}
            {keys.map((k) => {
              const current =
                bucket.keys.find((bk) => bk.accessKeyId === k.accessKeyId)?.permissions ?? NO_PERMISSIONS;
              return (
                <div
                  key={k.accessKeyId}
                  className="flex flex-wrap items-center justify-between gap-3 border-b py-2.5 last:border-b-0"
                >
                  <span className="break-all text-sm">{k.name}</span>
                  <div className="flex flex-wrap gap-4">
                    {PERMISSION_LABELS.map(([field, label]) => (
                      <label key={field} className="flex items-center gap-1.5 text-xs">
                        {label}
                        <Switch
                          aria-label={`${label} para ${k.name}`}
                          checked={current[field]}
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            void run(
                              () =>
                                api.setPermissions(bucket.id, {
                                  accessKeyId: k.accessKeyId,
                                  ...current,
                                  [field]: checked,
                                }),
                              'Permissão atualizada.',
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <DetailSection title="Cota">
          <div className="flex flex-wrap items-end gap-3 pt-3 text-xs text-muted-foreground">
            <label className="space-y-1">
              Tamanho máximo (GiB)
              <Input
                inputMode="decimal"
                value={maxGib}
                onChange={(e) => setMaxGib(e.target.value)}
                placeholder="Sem limite"
              />
            </label>
            <label className="space-y-1">
              Máximo de arquivos
              <Input
                inputMode="numeric"
                value={maxObjects}
                onChange={(e) => setMaxObjects(e.target.value)}
                placeholder="Sem limite"
              />
            </label>
            <Button variant="outline" className="text-foreground" disabled={busy} onClick={saveQuotas}>
              Salvar cota (PIN)
            </Button>
          </div>
        </DetailSection>

        <DetailSection title="Nomes do bucket" className="space-y-3">
          <div className="flex flex-wrap gap-x-5 gap-y-1 pt-2 text-xs">
            {ownNames.map((a) => (
              <span key={a} className="inline-flex items-center gap-1.5 break-all font-mono">
                {a}
                {ownNames.length > 1 && (
                  <button
                    type="button"
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                    disabled={busy}
                    aria-label={`Remover nome ${a}`}
                    onClick={() => void run(() => api.removeAlias(bucket.id, a), 'Nome removido.')}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
          <form
            className="flex max-w-md gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => api.addAlias(bucket.id, alias.trim()), 'Nome adicionado.').then(
                (ok) => ok && setAlias(''),
              );
            }}
          >
            <Input
              aria-label="Novo nome"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="outro-nome"
            />
            <Button type="submit" variant="outline" disabled={busy || !alias.trim()}>
              Adicionar (PIN)
            </Button>
          </form>
        </DetailSection>
      </DialogContent>
    </Dialog>
  );
}
