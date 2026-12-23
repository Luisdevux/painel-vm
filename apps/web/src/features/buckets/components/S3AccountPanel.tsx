import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { S3Account, S3AccountBucket, S3AccountProvider } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { s3AccountsApi } from '../api/s3-accounts.api';
import { toastBucketCreated } from '../lib/bucket-created';

interface ProviderInfo {
  label: string;
  region: string;
  hint: string;
  keyHint: string;
  address: 'url' | 'region' | 'account';
  endpoint?: (value: string) => string;
}

export const S3_PROVIDERS: Record<S3AccountProvider, ProviderInfo> = {
  minio: {
    label: 'MinIO',
    region: 'us-east-1',
    hint: 'Servidor MinIO próprio. Use o endereço da API S3 (porta 9000), não o do console.',
    keyHint: 'Crie uma Access Key no console do MinIO.',
    address: 'url',
  },
  r2: {
    label: 'Cloudflare R2',
    region: 'auto',
    hint: 'Object storage da Cloudflare.',
    keyHint: 'Crie um token de API do R2 com permissão de administrador, para listar e criar buckets.',
    address: 'account',
    endpoint: (id) => `https://${id}.r2.cloudflarestorage.com`,
  },
  s3: {
    label: 'AWS S3',
    region: 'us-east-1',
    hint: 'Uma conta por região: para abrir buckets de outra região, conecte de novo com ela.',
    keyHint: 'Use uma chave do IAM com acesso ao S3, nunca a do usuário root.',
    address: 'region',
    endpoint: (region) => `https://s3.${region}.amazonaws.com`,
  },
  b2: {
    label: 'Backblaze B2',
    region: 'us-west-004',
    hint: 'A região aparece no endpoint do bucket, por exemplo us-west-004.',
    keyHint: 'Crie uma Application Key com acesso a todos os buckets. A Master Key não funciona no S3.',
    address: 'region',
    endpoint: (region) => `https://s3.${region}.backblazeb2.com`,
  },
  custom: {
    label: 'Outro S3',
    region: 'us-east-1',
    hint: 'Qualquer servidor compatível com a API S3 (Wasabi, SeaweedFS, Ceph, Oracle...).',
    keyHint: 'A chave precisa poder listar os buckets.',
    address: 'url',
  },
};

const errorMessage = (err: unknown) =>
  err instanceof ApiClientError ? err.message : 'Erro ao falar com o servidor S3.';

/** Buckets de uma conta MinIO, R2, AWS S3, B2 ou compatível. */
export function S3AccountPanel({
  account,
  onOpenFiles,
}: {
  account: S3Account;
  onOpenFiles: (connectionId: string) => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [newBucket, setNewBucket] = useState('');
  const bucketsKey = queryKeys.s3Accounts.buckets(account.id);
  const buckets = useQuery({
    queryKey: bucketsKey,
    queryFn: () => s3AccountsApi.listBuckets(account.id),
    staleTime: 15_000,
  });

  const run = async <T,>(action: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const result = await action();
      if (success) toast.success(success);
      return result;
    } catch (err) {
      toast.error(errorMessage(err));
      return undefined;
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: bucketsKey });
    }
  };

  const openFiles = async (bucket: S3AccountBucket) => {
    if (bucket.panelConnectionId) {
      onOpenFiles(bucket.panelConnectionId);
      return;
    }
    const result = await run(() => s3AccountsApi.openBucket(account.id, bucket.name));
    if (result) {
      await qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
      onOpenFiles(result.connectionId);
    }
  };

  const create = async () => {
    const name = newBucket.trim();
    const created = await run(() => s3AccountsApi.createBucket(account.id, name));
    if (created) {
      setNewBucket('');
      toastBucketCreated(name, created.connected);
      void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
    }
  };

  const remove = async (bucket: S3AccountBucket) => {
    const ok = await confirm({
      title: `Excluir o bucket "${bucket.name}"?`,
      description: 'A exclusão é permanente e só funciona com o bucket vazio.',
      confirmLabel: 'Excluir (PIN)',
      requireTypedText: bucket.name,
    });
    if (!ok) return;
    await run(() => s3AccountsApi.deleteBucket(account.id, bucket.name), 'Bucket excluído.');
    void qc.invalidateQueries({ queryKey: queryKeys.buckets.connections });
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">
            Buckets
            {buckets.data && (
              <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">
                {buckets.data.length}
              </span>
            )}
          </CardTitle>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            aria-label="Atualizar buckets"
            onClick={() => void buckets.refetch()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${buckets.isFetching ? 'animate-spin' : ''}`} />
          </Button>
        </div>
        <CardDescription className="break-all text-xs">
          {S3_PROVIDERS[account.provider].label} · {account.endpoint} · região {account.region} · chave{' '}
          {account.accessKeyIdPreview}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {buckets.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : !buckets.data ? (
          <QueryErrorCard
            error={buckets.error}
            title={`Erro ao listar buckets de "${account.name}"`}
            onRetry={() => void buckets.refetch()}
            isRetrying={buckets.isFetching}
          />
        ) : (
          <>
            <form
              className="mb-3 flex max-w-md gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <Input
                aria-label="Nome do novo bucket"
                value={newBucket}
                onChange={(e) => setNewBucket(e.target.value)}
                placeholder="nome do novo bucket"
              />
              <Button type="submit" variant="outline" disabled={busy || !newBucket.trim()}>
                <Plus className="h-3.5 w-3.5" /> Criar (PIN)
              </Button>
            </form>
            {buckets.data.length === 0 && (
              <p className="text-xs text-muted-foreground">Nenhum bucket nesta conta.</p>
            )}
            {buckets.data.map((b) => (
              <div key={b.name} className="flex items-center gap-3 border-b py-3 last:border-b-0">
                <span className="min-w-0 flex-1 break-all font-mono text-sm font-medium">{b.name}</span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void openFiles(b)}>
                    Abrir arquivos
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
                    disabled={busy}
                    title="Excluir bucket vazio (PIN)"
                    aria-label={`Excluir bucket ${b.name}`}
                    onClick={() => void remove(b)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}

const R2_ENDPOINT_RE = /^https:\/\/(.+)\.r2\.cloudflarestorage\.com$/;

export function S3AccountForm({
  provider,
  account,
  onSaved,
}: {
  provider: S3AccountProvider;
  account: S3Account | null;
  onSaved: (account: S3Account) => void;
}) {
  const info = S3_PROVIDERS[provider];
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(account?.name ?? '');
  const [region, setRegion] = useState(account?.region ?? info.region);
  const [address, setAddress] = useState(
    info.address === 'account'
      ? (R2_ENDPOINT_RE.exec(account?.endpoint ?? '')?.[1] ?? '')
      : (account?.endpoint ?? ''),
  );
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');

  const submit = async () => {
    const source = (info.address === 'region' ? region : address).trim();
    setBusy(true);
    try {
      const saved = await s3AccountsApi.save(
        {
          name,
          provider,
          endpoint: info.endpoint ? info.endpoint(source) : source,
          region: region.trim(),
          accessKeyId,
          secretAccessKey,
        },
        account?.id,
      );
      toast.success(`"${saved.name}" conectado.`);
      onSaved(saved);
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="text-xs text-muted-foreground">{info.hint}</p>
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Nome</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={info.label} required />
      </label>
      {info.address !== 'region' && (
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">
            {info.address === 'account' ? 'ID da conta Cloudflare' : 'Endereço da API S3'}
          </span>
          <Input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={info.address === 'account' ? '32 letras e números' : 'https://s3.exemplo.com'}
            required
          />
        </label>
      )}
      {info.address !== 'account' && (
        <label className="block space-y-1">
          <span className="text-xs text-muted-foreground">Região</span>
          <Input
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            placeholder={info.region}
            required
          />
        </label>
      )}
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Access Key ID</span>
        <Input
          autoComplete="off"
          value={accessKeyId}
          onChange={(e) => setAccessKeyId(e.target.value)}
          placeholder={account ? `Atual: ${account.accessKeyIdPreview}` : ''}
          required={!account}
        />
      </label>
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Secret Access Key</span>
        <Input
          type="password"
          autoComplete="new-password"
          value={secretAccessKey}
          onChange={(e) => setSecretAccessKey(e.target.value)}
          placeholder={account ? 'Deixe as duas em branco para manter' : ''}
          required={!account}
        />
        <span className="block text-[11px] text-muted-foreground">
          {info.keyHint} Fica criptografada no cofre e não é mostrada de novo.
        </span>
      </label>
      <DialogFooter>
        <Button type="submit" variant="outline" disabled={busy}>
          {busy ? 'Testando...' : 'Testar e salvar (PIN)'}
        </Button>
      </DialogFooter>
    </form>
  );
}
