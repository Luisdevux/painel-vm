import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, KeyRound, Lock, Mail, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { SnippetCategory } from '@vmcontrol/shared';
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
import { authApi } from '@/features/auth/api/auth.api';
import {
  useAuthSession,
  useChangePinMutation,
  useSetupPinMutation,
} from '@/features/auth/hooks/use-session';
import { snippetsApi } from '../api/snippets.api';

export function SettingsPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { data: session } = useAuthSession();
  const setupPin = useSetupPinMutation();
  const changePin = useChangePinMutation();

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  const [snipName, setSnipName] = useState('');
  const [snipCategory, setSnipCategory] = useState<SnippetCategory>('host');
  const [snipCmd, setSnipCmd] = useState('');
  const [newEmail, setNewEmail] = useState('');

  const allowedEmailsQuery = useQuery({
    queryKey: queryKeys.auth.allowedEmails,
    queryFn: authApi.listAllowedEmails,
  });
  const allowedEmailsData = allowedEmailsQuery.data;

  const addEmailMutation = useMutation({
    mutationFn: (email: string) => authApi.addAllowedEmail({ email }),
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.auth.allowedEmails, updated);
      setNewEmail('');
      toast.success('E-mail autorizado em tempo real (sem precisar reiniciar).');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao autorizar e-mail.');
    },
  });

  const removeEmailMutation = useMutation({
    mutationFn: (email: string) => authApi.removeAllowedEmail(email),
    onSuccess: (updated, email) => {
      qc.setQueryData(queryKeys.auth.allowedEmails, updated);
      toast.success(`Acesso revogado para ${email}.`);
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover e-mail.');
    },
  });

  const snippetsQuery = useQuery({
    queryKey: queryKeys.snippets.list,
    queryFn: snippetsApi.list,
  });
  const snippets = snippetsQuery.data ?? [];

  const createSnippet = useMutation({
    mutationFn: snippetsApi.create,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.snippets.list });
      setSnipName('');
      setSnipCmd('');
      toast.success('Snippet salvo no MongoDB Atlas.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao salvar snippet.');
    },
  });

  const deleteSnippet = useMutation({
    mutationFn: snippetsApi.remove,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.snippets.list });
      toast.success('Snippet removido.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover snippet.');
    },
  });

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (newPin.length < 6) {
      toast.error('O PIN precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (newPin !== confirmPin) {
      toast.error('A confirmação do PIN não confere.');
      return;
    }
    try {
      if (session?.pinConfigured) {
        await changePin.mutateAsync({ currentPin, newPin });
        toast.success('PIN alterado com sucesso!');
      } else {
        await setupPin.mutateAsync({ pin: newPin });
        toast.success('PIN configurado com sucesso!');
      }
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao atualizar PIN.');
    }
  };

  const handleSnippetSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!snipName.trim() || !snipCmd.trim()) return;
    createSnippet.mutate({
      name: snipName.trim(),
      category: snipCategory,
      command: snipCmd.trim(),
      requiresSudo: false,
    });
  };

  return (
    <div>
      <PageHeader
        title="Configurações & Segurança"
        description="Gerencie seu PIN de modo elevado e comandos favoritos persistidos no MongoDB Atlas."
      />

      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              E-mails Autorizados (Whitelist Zero Trust)
            </CardTitle>
            <CardDescription>
              Libere ou revogue e-mails em tempo real sem reiniciar o servidor. Persistido no MongoDB Atlas com
              cache local protegido (0600) e proteção anti-lockout.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-start gap-2 rounded-md border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Lembrete: além de liberar o e-mail abaixo, adicione-o também na política{' '}
                <strong>Acesso Admin</strong> do Cloudflare Zero Trust para que ele consiga receber o código OTP de
                login.
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (newEmail.trim()) addEmailMutation.mutate(newEmail.trim());
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <Input
                type="email"
                placeholder="novo.admin@exemplo.com"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="font-mono text-xs"
              />
              <Button
                type="submit"
                size="sm"
                className="shrink-0"
                disabled={!newEmail.trim() || addEmailMutation.isPending}
              >
                <Plus className="h-4 w-4" /> Liberar E-mail (PIN)
              </Button>
            </form>

            {allowedEmailsQuery.isError ? (
              <QueryErrorCard
                error={allowedEmailsQuery.error}
                title="Erro ao carregar whitelist de e-mails"
                onRetry={() => void allowedEmailsQuery.refetch()}
                isRetrying={allowedEmailsQuery.isFetching}
              />
            ) : allowedEmailsQuery.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : (
              <div className="divide-y rounded-lg border">
                {!allowedEmailsData?.emails.length ? (
                  <p className="px-4 py-4 text-center text-xs text-muted-foreground">
                    Nenhuma restrição adicional de e-mail configurada (qualquer usuário aprovado pelo Cloudflare
                    Access pode entrar).
                  </p>
                ) : (
                  allowedEmailsData.emails.map((item) => {
                    const isSelf = session?.email.toLowerCase() === item.email.toLowerCase();
                    return (
                      <div
                        key={item.email}
                        className="flex items-center justify-between gap-2 px-3 py-2.5 font-mono text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {item.source === 'env' ? (
                            <Lock className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                          ) : (
                            <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          )}
                          <span className="truncate font-medium">{item.email}</span>
                          <Badge variant={item.source === 'env' ? 'secondary' : 'outline'} className="text-[10px]">
                            {item.source === 'env' ? 'Owner (.env)' : 'Painel'}
                          </Badge>
                          {isSelf && (
                            <Badge variant="success" className="text-[10px]">
                              Você
                            </Badge>
                          )}
                        </div>
                        {item.removable && !isSelf ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            disabled={removeEmailMutation.isPending}
                            title="Revogar acesso (PIN)"
                            aria-label={`Revogar acesso de ${item.email}`}
                            onClick={async () => {
                              if (await confirm(`Revogar o acesso do e-mail ${item.email}?`)) {
                                removeEmailMutation.mutate(item.email);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : (
                          <span className="text-[10px] text-muted-foreground">Protegido</span>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4" />
              {session === undefined
                ? 'PIN do Modo Elevado'
                : session.pinConfigured
                  ? 'Alterar PIN do Modo Elevado'
                  : 'Configurar PIN Inicial'}
            </CardTitle>
            <CardDescription>
              Armazenado com hash scrypt no MongoDB Atlas e em cache local protegido (chmod 600).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {session === undefined ? (
              <Skeleton className="h-44 w-full" />
            ) : (
              <form onSubmit={(e) => void handlePinSubmit(e)} className="space-y-3">
                {session.pinConfigured && (
                  <div className="space-y-1">
                    <label className="text-xs text-muted-foreground">PIN atual</label>
                    <Input
                      type="password"
                      value={currentPin}
                      onChange={(e) => setCurrentPin(e.target.value)}
                      placeholder="••••••"
                      className="font-mono"
                    />
                  </div>
                )}
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Novo PIN (mín. 6 caracteres)</label>
                  <Input
                    type="password"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    placeholder="••••••"
                    className="font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground">Confirmar novo PIN</label>
                  <Input
                    type="password"
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(e.target.value)}
                    placeholder="••••••"
                    className="font-mono"
                  />
                </div>
                <Button type="submit" disabled={setupPin.isPending || changePin.isPending}>
                  {session.pinConfigured ? 'Atualizar PIN' : 'Salvar PIN'}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Snippets de Comandos (MongoDB Atlas)</CardTitle>
            <CardDescription>
              Atalhos reutilizáveis para o Terminal Host, Kubernetes e Console RCON.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleSnippetSubmit} className="space-y-2.5">
              <div className="flex gap-2">
                <Input
                  placeholder="Nome do snippet (ex: Status K3s)"
                  value={snipName}
                  onChange={(e) => setSnipName(e.target.value)}
                />
                <select
                  value={snipCategory}
                  onChange={(e) => setSnipCategory(e.target.value as SnippetCategory)}
                  className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="host">Host</option>
                  <option value="k8s">K8s</option>
                  <option value="rcon">RCON</option>
                </select>
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Comando (ex: systemctl status k3s --no-pager)"
                  value={snipCmd}
                  onChange={(e) => setSnipCmd(e.target.value)}
                  className="font-mono text-xs"
                />
                <Button type="submit" size="sm" disabled={createSnippet.isPending}>
                  <Plus className="h-4 w-4" /> Salvar
                </Button>
              </div>
            </form>

            <div className="space-y-2">
              {snippetsQuery.isError ? (
                <QueryErrorCard
                  error={snippetsQuery.error}
                  title="Erro ao carregar snippets"
                  onRetry={() => void snippetsQuery.refetch()}
                  isRetrying={snippetsQuery.isFetching}
                />
              ) : snippetsQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : snippets.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  Nenhum snippet salvo ainda.
                </p>
              ) : (
                snippets.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{s.name}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {s.category}
                        </Badge>
                      </div>
                      <code className="block truncate font-mono text-xs text-muted-foreground">
                        {s.command}
                      </code>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remover snippet ${s.name}`}
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      disabled={deleteSnippet.isPending}
                      onClick={async () => {
                        if (await confirm(`Remover snippet "${s.name}"?`)) {
                          deleteSnippet.mutate(s.id);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>
        </div>
      </div>
    </div>
  );
}
