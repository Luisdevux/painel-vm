import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { SnippetCategory } from '@vmcontrol/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import {
  useAuthSession,
  useChangePinMutation,
  useSetupPinMutation,
} from '@/features/auth/hooks/use-session';
import { snippetsApi } from '../api/snippets.api';

export function SettingsPage() {
  const qc = useQueryClient();
  const { data: session } = useAuthSession();
  const setupPin = useSetupPinMutation();
  const changePin = useChangePinMutation();

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  const [snipName, setSnipName] = useState('');
  const [snipCategory, setSnipCategory] = useState<SnippetCategory>('host');
  const [snipCmd, setSnipCmd] = useState('');

  const { data: snippets = [] } = useQuery({
    queryKey: queryKeys.snippets.list,
    queryFn: snippetsApi.list,
  });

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

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4" />
              {session?.pinConfigured ? 'Alterar PIN do Modo Elevado' : 'Configurar PIN Inicial'}
            </CardTitle>
            <CardDescription>
              Armazenado com hash scrypt no MongoDB Atlas e em cache local protegido (chmod 600).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handlePinSubmit(e)} className="space-y-3">
              {session?.pinConfigured && (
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
                {session?.pinConfigured ? 'Atualizar PIN' : 'Salvar PIN'}
              </Button>
            </form>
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
              {snippets.length === 0 ? (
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
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => deleteSnippet.mutate(s.id)}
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
  );
}
