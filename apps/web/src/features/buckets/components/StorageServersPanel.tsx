import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { BucketProvider, GarageServer, S3Account } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Button } from '@/components/ui/button';
import { DetailSection } from '@/components/ui/details';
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
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { garageApi } from '../api/garage.api';
import { s3AccountsApi } from '../api/s3-accounts.api';
import { GarageAdminPanel } from './GarageAdminPanel';
import { S3AccountForm, S3AccountPanel, S3_PROVIDERS } from './S3AccountPanel';

type Entry = { kind: 'garage'; server: GarageServer } | { kind: 's3'; server: S3Account };

const PROVIDERS = ['garage', 'minio', 'r2', 's3', 'b2', 'custom'] as const satisfies BucketProvider[];
const providerLabel = (p: BucketProvider) => (p === 'garage' ? 'Garage' : S3_PROVIDERS[p].label);

const errorMessage = (err: unknown) =>
  err instanceof ApiClientError ? err.message : 'Erro ao falar com o servidor.';

/** Escolhe e cadastra servidores de armazenamento; cada tipo tem seu painel de administração. */
export function StorageServersPanel({ onOpenFiles }: { onOpenFiles: (connectionId: string) => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ provider: BucketProvider; editing: Entry | null } | null>(null);

  const garages = useQuery({
    queryKey: queryKeys.garage.servers,
    queryFn: garageApi.listServers,
    staleTime: 30_000,
  });
  const accounts = useQuery({
    queryKey: queryKeys.s3Accounts.all,
    queryFn: s3AccountsApi.list,
    staleTime: 30_000,
  });

  if (garages.isLoading || accounts.isLoading) return <Skeleton className="h-64 w-full" />;
  const failed = !garages.data ? garages : !accounts.data ? accounts : null;
  if (failed) {
    return (
      <QueryErrorCard
        error={failed.error}
        title="Erro ao carregar os servidores"
        onRetry={() => void failed.refetch()}
        isRetrying={failed.isFetching}
      />
    );
  }

  const entries: Entry[] = [
    ...(garages.data ?? []).map((server): Entry => ({ kind: 'garage', server })),
    ...(accounts.data ?? []).map((server): Entry => ({ kind: 's3', server })),
  ];
  const selected = entries.find((e) => e.server.id === selectedId) ?? entries[0] ?? null;

  const refreshLists = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.garage.servers });
    void qc.invalidateQueries({ queryKey: queryKeys.s3Accounts.all });
  };

  const onSaved = (id: string) => {
    setDialog(null);
    setSelectedId(id);
    refreshLists();
    void qc.invalidateQueries({ queryKey: queryKeys.garage.overview(id) });
  };

  const remove = async ({ kind, server }: Entry) => {
    const ok = await confirm({
      title: `Remover "${server.name}" do painel?`,
      description:
        'Só o cadastro e as credenciais deste servidor são apagados. Buckets, arquivos e as conexões já abertas em Arquivos continuam.',
      confirmLabel: 'Remover (PIN)',
    });
    if (!ok) return;
    try {
      await (kind === 'garage' ? garageApi.removeServer(server.id) : s3AccountsApi.remove(server.id));
      toast.success('Servidor removido do painel.');
      setSelectedId(null);
    } catch (err) {
      toast.error(errorMessage(err));
    }
    refreshLists();
  };

  const editing = dialog?.editing ?? null;

  return (
    <div className="space-y-8">
      <DetailSection
        title="Servidores"
        count={entries.length}
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDialog({ provider: 'garage', editing: null })}
          >
            <Plus className="h-3.5 w-3.5" /> Conectar servidor
          </Button>
        }
      >
        <div role="group" aria-label="Servidores">
          {entries.map((entry) => {
            const { kind, server } = entry;
            const active = server.id === selected?.server.id;
            const local = kind === 'garage' && server.local;
            const provider = kind === 'garage' ? 'garage' : server.provider;
            return (
              <div key={server.id} className="flex items-center gap-1 border-b last:border-b-0">
                <button
                  type="button"
                  aria-pressed={active}
                  className={cn(
                    'flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 text-left transition-colors',
                    !active && 'text-muted-foreground hover:text-foreground',
                  )}
                  onClick={() => setSelectedId(server.id)}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      active
                        ? 'bg-emerald-500 dark:bg-emerald-400'
                        : 'border-[1.5px] border-muted-foreground',
                    )}
                  />
                  <span className={cn('truncate text-[15px]', active && 'font-medium')}>{server.name}</span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {providerLabel(provider)}
                    {local && ' nesta VPS'}
                  </span>
                </button>
                {!local && (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-muted-foreground"
                      aria-label={`Editar servidor ${server.name}`}
                      onClick={() => setDialog({ provider, editing: entry })}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
                      aria-label={`Remover servidor ${server.name}`}
                      onClick={() => void remove(entry)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </DetailSection>

      {!selected ? (
        <p className="text-sm text-muted-foreground">
          Nenhum servidor conectado. Conecte um Garage, MinIO, R2, AWS S3 ou Backblaze B2.
        </p>
      ) : selected.kind === 'garage' ? (
        <GarageAdminPanel key={selected.server.id} server={selected.server} onOpenFiles={onOpenFiles} />
      ) : (
        <S3AccountPanel key={selected.server.id} account={selected.server} onOpenFiles={onOpenFiles} />
      )}

      {dialog && (
        <Dialog open onOpenChange={(open) => !open && setDialog(null)}>
          <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{editing ? `Editar "${editing.server.name}"` : 'Conectar servidor'}</DialogTitle>
              <DialogDescription>A conexão é testada antes de salvar.</DialogDescription>
            </DialogHeader>
            {!editing && (
              <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border/70 pb-1" role="group" aria-label="Tipo de servidor">
                {PROVIDERS.map((p) => (
                  <Button
                    key={p}
                    size="sm"
                    variant="filter"
                    className="-mb-px px-0 text-xs"
                    aria-pressed={dialog.provider === p}
                    onClick={() => setDialog({ provider: p, editing: null })}
                  >
                    {providerLabel(p)}
                  </Button>
                ))}
              </div>
            )}
            {dialog.provider === 'garage' ? (
              <GarageServerForm
                server={editing?.kind === 'garage' ? editing.server : null}
                onSaved={(s) => onSaved(s.id)}
              />
            ) : (
              <S3AccountForm
                key={dialog.provider}
                provider={dialog.provider}
                account={editing?.kind === 's3' ? editing.server : null}
                onSaved={(s) => onSaved(s.id)}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

const FIELDS = [
  {
    name: 'name',
    label: 'Nome',
    placeholder: 'Garage principal',
    hint: 'Como ele aparece no painel.',
    required: true,
  },
  {
    name: 'adminUrl',
    label: 'API de administração',
    placeholder: 'https://garage-admin.exemplo.com',
    hint: 'Porta 3903 do Garage. Use https://; http:// só em rede privada.',
    required: true,
  },
  {
    name: 's3Url',
    label: 'API S3',
    placeholder: 'https://s3.exemplo.com',
    hint: 'Porta 3900 do Garage.',
    required: true,
  },
  {
    name: 's3PublicUrl',
    label: 'API S3 pública (opcional)',
    placeholder: 'https://s3.exemplo.com',
    hint: 'Preencha se a API S3 acima só abre na rede interna.',
    required: false,
  },
  {
    name: 'webUrl',
    label: 'Endereço web (opcional)',
    placeholder: 'http://10.0.0.5:3902',
    hint: 'Porta 3902 (s3_web), acessível pelo túnel desta VPS. Necessário para tornar buckets públicos.',
    required: false,
  },
  {
    name: 'region',
    label: 'Região',
    placeholder: 'garage',
    hint: 'Valor de s3_region no garage.toml.',
    required: true,
  },
] as const;

function GarageServerForm({
  server,
  onSaved,
}: {
  server: GarageServer | null;
  onSaved: (server: GarageServer) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState('');
  const [values, setValues] = useState({
    name: server?.name ?? '',
    adminUrl: server?.adminUrl ?? '',
    s3Url: server?.s3Url ?? '',
    s3PublicUrl: server?.s3PublicUrl ?? '',
    webUrl: server?.webUrl ?? '',
    region: server?.region ?? 'garage',
  });

  const submit = async () => {
    setBusy(true);
    try {
      const saved = await garageApi.saveServer({ ...values, adminToken: token }, server?.id);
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
      <p className="text-xs text-muted-foreground">
        Funciona com Garage 0.9, 1.x e 2.x, com chaves, cotas e endereço público.
      </p>
      {FIELDS.map((f) => (
        <label key={f.name} className="block space-y-1">
          <span className="text-xs text-muted-foreground">{f.label}</span>
          <Input
            value={values[f.name]}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            placeholder={f.placeholder}
            required={f.required}
          />
          <span className="block text-[11px] text-muted-foreground">{f.hint}</span>
        </label>
      ))}
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Token de administração</span>
        <Input
          type="password"
          autoComplete="new-password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          required={!server}
          placeholder={server ? 'Deixe em branco para manter o atual' : ''}
        />
        <span className="block text-[11px] text-muted-foreground">
          O admin_token do garage.toml. Fica criptografado no cofre e não é mostrado de novo.
        </span>
      </label>
      <DialogFooter>
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? 'Testando...' : 'Testar e salvar (PIN)'}
        </Button>
      </DialogFooter>
    </form>
  );
}
