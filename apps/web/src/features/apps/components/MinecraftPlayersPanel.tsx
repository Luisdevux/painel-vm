import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Crown,
  MessageSquare,
  Plus,
  RefreshCw,
  Shield,
  ShieldOff,
  UserCheck,
  UserMinus,
  Users,
  UserX,
} from 'lucide-react';
import { toast } from 'sonner';
import type { MinecraftPlayerActionBody, MinecraftPropertiesResponse } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { appsApi } from '../api/apps.api';

function PlayerAvatar({ name, uuid }: { name: string; uuid?: string | null }) {
  const [failed, setFailed] = useState(false);
  const key = (uuid && uuid.length >= 32 ? uuid : name).trim();

  if (failed || !key) {
    return (
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border bg-muted font-mono text-xs font-bold uppercase text-muted-foreground">
        {name.slice(0, 2)}
      </div>
    );
  }

  return (
    <img
      src={appsApi.playerAvatarUrl(key)}
      alt={name}
      width={32}
      height={32}
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-8 w-8 shrink-0 rounded border bg-muted object-cover"
      style={{ imageRendering: 'pixelated' }}
    />
  );
}

type AccessTab = 'whitelist' | 'ops' | 'banned' | 'banned-ips' | 'recent';

interface MinecraftPlayersPanelProps {
  properties?: MinecraftPropertiesResponse;
}

export function MinecraftPlayersPanel({ properties }: MinecraftPlayersPanelProps) {
  const qc = useQueryClient();
  const confirm = useConfirm();

  const [subTab, setSubTab] = useState<AccessTab>('whitelist');
  const [newTarget, setNewTarget] = useState('');
  const [newReason, setNewReason] = useState('');
  const [newOpLevel, setNewOpLevel] = useState(4);

  // Modal de ação rápida (Kick / Ban / Whisper)
  const [actionDialog, setActionDialog] = useState<{
    action: 'kick' | 'ban' | 'whisper';
    playerName: string;
  } | null>(null);
  const [dialogText, setDialogText] = useState('');

  const playersQuery = useQuery({
    queryKey: queryKeys.apps.minecraftPlayers,
    queryFn: appsApi.getMinecraftPlayers,
    refetchInterval: 10_000,
  });

  const actionMutation = useMutation({
    mutationFn: (body: MinecraftPlayerActionBody) => appsApi.executePlayerAction(body),
    onSuccess: (res) => {
      toast.success(`${res.target}: ${res.output}`);
      setNewTarget('');
      setNewReason('');
      setActionDialog(null);
      setDialogText('');
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPlayers });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPing });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJson('whitelist.json') });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJson('ops.json') });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJson('banned-players.json') });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftJson('banned-ips.json') });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao executar ação de jogador.'),
  });

  const toggleWhitelistMutation = useMutation({
    mutationFn: async (enable: boolean) => {
      const existing = properties?.entries ?? [];
      const hasKey = existing.some((e) => e.key === 'white-list');
      const nextEntries = hasKey
        ? existing.map((e) => (e.key === 'white-list' ? { key: e.key, value: String(enable) } : e))
        : [...existing, { key: 'white-list', value: String(enable) }];
      await appsApi.updateProperties(nextEntries);
      // Tenta aplicar ao vivo via RCON também (best-effort)
      if (playersQuery.data?.online) {
        await appsApi.minecraftRcon(enable ? 'whitelist on' : 'whitelist off').catch(() => undefined);
      }
      return enable;
    },
    onSuccess: (enabled) => {
      toast.success(`Whitelist ${enabled ? 'ativada' : 'desativada'}!`);
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftPlayers });
      void qc.invalidateQueries({ queryKey: queryKeys.apps.minecraftProperties });
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao alternar whitelist.'),
  });

  const data = playersQuery.data;

  const handleAddEntry = () => {
    const target = newTarget.trim();
    if (!target) return;
    if (subTab === 'whitelist') {
      actionMutation.mutate({ action: 'whitelist-add', target });
    } else if (subTab === 'ops') {
      actionMutation.mutate({ action: 'op', target, opLevel: newOpLevel });
    } else if (subTab === 'banned') {
      actionMutation.mutate({
        action: 'ban',
        target,
        reason: newReason.trim() || undefined,
      });
    } else if (subTab === 'banned-ips') {
      actionMutation.mutate({
        action: 'ban-ip',
        target,
        reason: newReason.trim() || undefined,
      });
    }
  };

  if (playersQuery.isError) {
    return (
      <QueryErrorCard
        error={playersQuery.error}
        title="Erro ao consultar jogadores e listas de acesso"
        onRetry={() => void playersQuery.refetch()}
        isRetrying={playersQuery.isFetching}
      />
    );
  }

  if (playersQuery.isLoading || !data) {
    return <Skeleton className="h-64 w-full" />;
  }

  return (
    <div className="space-y-4">
      {/* Card 1: Jogadores Online Agora */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Users className="h-4 w-4 text-primary" />
              Jogadores Online Agora
              <Badge variant={data.online ? 'success' : 'secondary'} className="font-mono text-[11px]">
                {data.online ? `${data.playersOnline}/${data.playersMax}` : 'Servidor Offline'}
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs">
              Moderação em tempo real via RCON (avatares servidos localmente via proxy com cache).
            </CardDescription>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void playersQuery.refetch()}
            disabled={playersQuery.isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${playersQuery.isFetching ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        </CardHeader>
        <CardContent>
          {!data.online ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Servidor offline. Você ainda pode editar Whitelist, Operadores e Banimentos abaixo — as alterações são salvas diretamente nos arquivos JSON com UUID da Mojang.
            </p>
          ) : data.onlinePlayers.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              Nenhum jogador conectado no momento ({data.playersOnline}/{data.playersMax} slots).
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {data.onlinePlayers.map((p) => (
                <div
                  key={p.name}
                  className="flex flex-col gap-2.5 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PlayerAvatar name={p.name} uuid={p.uuid} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-mono text-xs font-semibold">{p.name}</span>
                        {p.isOp && (
                          <Badge variant="warning" className="text-[10px]">
                            OP {p.opLevel ?? 4}
                          </Badge>
                        )}
                        {p.isWhitelisted && (
                          <Badge variant="outline" className="text-[10px]">
                            Whitelist
                          </Badge>
                        )}
                      </div>
                      {p.uuid && (
                        <p className="truncate font-mono text-[10px] text-muted-foreground">{p.uuid}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <select
                      aria-label={`Alterar gamemode de ${p.name}`}
                      defaultValue=""
                      disabled={actionMutation.isPending}
                      onChange={(e) => {
                        const gm = e.target.value as 'survival' | 'creative' | 'adventure' | 'spectator';
                        if (!gm) return;
                        actionMutation.mutate({ action: 'gamemode', target: p.name, gamemode: gm });
                        e.target.value = '';
                      }}
                      className="h-7 rounded-md border border-input bg-background px-1.5 font-mono text-[11px]"
                    >
                      <option value="" disabled>
                        Modo...
                      </option>
                      <option value="survival">Survival</option>
                      <option value="creative">Creative</option>
                      <option value="adventure">Adventure</option>
                      <option value="spectator">Spectator</option>
                    </select>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      title={`Enviar mensagem (/tell) para ${p.name}`}
                      disabled={actionMutation.isPending}
                      onClick={() => {
                        setDialogText('');
                        setActionDialog({ action: 'whisper', playerName: p.name });
                      }}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      title={p.isOp ? `Remover OP de ${p.name}` : `Dar OP para ${p.name}`}
                      disabled={actionMutation.isPending}
                      onClick={() =>
                        actionMutation.mutate({ action: p.isOp ? 'deop' : 'op', target: p.name })
                      }
                    >
                      {p.isOp ? (
                        <ShieldOff className="h-3.5 w-3.5 text-amber-500" />
                      ) : (
                        <Crown className="h-3.5 w-3.5 text-amber-500" />
                      )}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-amber-500"
                      title={`Expulsar (Kick) ${p.name}`}
                      disabled={actionMutation.isPending}
                      onClick={() => {
                        setDialogText('');
                        setActionDialog({ action: 'kick', playerName: p.name });
                      }}
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7 text-rose-500"
                      title={`Banir ${p.name}`}
                      disabled={actionMutation.isPending}
                      onClick={() => {
                        setDialogText('');
                        setActionDialog({ action: 'ban', playerName: p.name });
                      }}
                    >
                      <Ban className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Card 2: Controle de Acesso Visual (Whitelist, OPs, Banidos, IPs, Recentes) */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Shield className="h-4 w-4 text-primary" />
                Controle de Acesso (Whitelist, OPs &amp; Banimentos)
              </CardTitle>
              <CardDescription className="text-xs">
                Gerenciamento visual com resolução automática de UUID na Mojang — funciona online ou offline.
              </CardDescription>
            </div>
            <label className="flex cursor-pointer items-center gap-2 rounded-md border bg-muted/20 px-3 py-1.5 text-xs">
              <Switch
                checked={data.whitelistEnabled}
                disabled={toggleWhitelistMutation.isPending}
                onCheckedChange={(checked) => toggleWhitelistMutation.mutate(checked)}
              />
              <span>Whitelist {data.whitelistEnabled ? 'Ativada' : 'Desativada'}</span>
            </label>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Sub-abas */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['whitelist', `Whitelist (${data.whitelist.length})`],
                ['ops', `Operadores (${data.ops.length})`],
                ['banned', `Banidos (${data.bannedPlayers.length})`],
                ['banned-ips', `IPs Banidos (${data.bannedIps.length})`],
                ['recent', `Recentes (${data.recentPlayers.length})`],
              ] as const
            ).map(([key, label]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={subTab === key ? 'default' : 'outline'}
                className="h-7 px-2.5 text-xs"
                onClick={() => {
                  setSubTab(key);
                  setNewTarget('');
                  setNewReason('');
                }}
              >
                {label}
              </Button>
            ))}
          </div>

          {/* Formulário rápido de adição */}
          {subTab !== 'recent' && (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                handleAddEntry();
              }}
            >
              <Input
                value={newTarget}
                onChange={(e) => setNewTarget(e.target.value)}
                placeholder={
                  subTab === 'banned-ips'
                    ? 'IP (ex: 203.0.113.10)'
                    : 'Nickname do jogador (ex: Notch)'
                }
                className="h-8 max-w-xs font-mono text-xs"
              />
              {subTab === 'ops' && (
                <select
                  aria-label="Nível de Operador"
                  value={newOpLevel}
                  onChange={(e) => setNewOpLevel(Number(e.target.value))}
                  className="h-8 rounded-md border border-input bg-background px-2 font-mono text-xs"
                >
                  <option value={1}>Nível 1 (Spawn)</option>
                  <option value={2}>Nível 2 (Comandos)</option>
                  <option value={3}>Nível 3 (Moderação)</option>
                  <option value={4}>Nível 4 (Total)</option>
                </select>
              )}
              {(subTab === 'banned' || subTab === 'banned-ips') && (
                <Input
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                  placeholder="Motivo (opcional)"
                  className="h-8 max-w-xs text-xs"
                />
              )}
              <Button
                type="submit"
                size="sm"
                className="h-8 text-xs"
                disabled={!newTarget.trim() || actionMutation.isPending}
              >
                <Plus className="h-3.5 w-3.5" />
                {subTab === 'whitelist'
                  ? 'Adicionar (PIN)'
                  : subTab === 'ops'
                    ? 'Tornar OP (PIN)'
                    : 'Banir (PIN)'}
              </Button>
            </form>
          )}

          {/* Lista conforme subTab */}
          {subTab === 'whitelist' && (
            <div className="divide-y rounded-lg border font-mono text-xs">
              {data.whitelist.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  Nenhum jogador na whitelist.
                </p>
              ) : (
                data.whitelist.map((w) => (
                  <div key={`${w.uuid}-${w.name}`} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <PlayerAvatar name={w.name} uuid={w.uuid} />
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{w.name}</div>
                        <div className="truncate text-[10px] text-muted-foreground">{w.uuid}</div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs text-rose-500"
                      disabled={actionMutation.isPending}
                      onClick={async () => {
                        if (await confirm(`Remover "${w.name}" da whitelist?`)) {
                          actionMutation.mutate({ action: 'whitelist-remove', target: w.name });
                        }
                      }}
                    >
                      <UserX className="h-3.5 w-3.5" /> Remover
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'ops' && (
            <div className="divide-y rounded-lg border font-mono text-xs">
              {data.ops.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  Nenhum operador configurado em <code>ops.json</code>.
                </p>
              ) : (
                data.ops.map((o) => (
                  <div key={`${o.uuid}-${o.name}`} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <PlayerAvatar name={o.name} uuid={o.uuid} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-semibold">{o.name}</span>
                          <Badge variant="warning" className="text-[10px]">
                            Nível {o.level}
                          </Badge>
                        </div>
                        <div className="truncate text-[10px] text-muted-foreground">{o.uuid}</div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs text-rose-500"
                      disabled={actionMutation.isPending}
                      onClick={async () => {
                        if (await confirm(`Remover privilégios de OP de "${o.name}"?`)) {
                          actionMutation.mutate({ action: 'deop', target: o.name });
                        }
                      }}
                    >
                      <ShieldOff className="h-3.5 w-3.5" /> DeOP
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'banned' && (
            <div className="divide-y rounded-lg border font-mono text-xs">
              {data.bannedPlayers.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  Nenhum jogador banido.
                </p>
              ) : (
                data.bannedPlayers.map((b) => (
                  <div key={`${b.uuid}-${b.name}`} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <PlayerAvatar name={b.name} uuid={b.uuid} />
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{b.name}</div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {b.reason ?? 'Sem motivo registrado'}
                          {b.source ? ` · por ${b.source}` : ''}
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={actionMutation.isPending}
                      onClick={() => actionMutation.mutate({ action: 'pardon', target: b.name })}
                    >
                      <UserCheck className="h-3.5 w-3.5" /> Desbanir
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'banned-ips' && (
            <div className="divide-y rounded-lg border font-mono text-xs">
              {data.bannedIps.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  Nenhum endereço IP banido.
                </p>
              ) : (
                data.bannedIps.map((b) => (
                  <div key={b.ip} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{b.ip}</div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {b.reason ?? 'Sem motivo registrado'}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={actionMutation.isPending}
                      onClick={() => actionMutation.mutate({ action: 'pardon-ip', target: b.ip })}
                    >
                      Desbanir IP
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === 'recent' && (
            <div className="divide-y rounded-lg border font-mono text-xs">
              {data.recentPlayers.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">
                  Nenhum histórico encontrado em <code>usercache.json</code>.
                </p>
              ) : (
                data.recentPlayers.map((r) => (
                  <div key={`${r.uuid}-${r.name}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <PlayerAvatar name={r.name} uuid={r.uuid} />
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{r.name}</div>
                        <div className="truncate text-[10px] text-muted-foreground">{r.uuid}</div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        disabled={actionMutation.isPending}
                        onClick={() => actionMutation.mutate({ action: 'whitelist-add', target: r.name })}
                      >
                        + Whitelist
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        disabled={actionMutation.isPending}
                        onClick={() => actionMutation.mutate({ action: 'op', target: r.name })}
                      >
                        + OP
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Dialog de Kick / Ban / Whisper */}
      <Dialog open={Boolean(actionDialog)} onOpenChange={(o) => !o && setActionDialog(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">
              {actionDialog?.action === 'kick'
                ? `Expulsar ${actionDialog.playerName}`
                : actionDialog?.action === 'ban'
                  ? `Banir ${actionDialog.playerName}`
                  : `Mensagem privada para ${actionDialog?.playerName}`}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {actionDialog?.action === 'whisper'
                ? 'Envia uma mensagem direta via /tell no jogo.'
                : 'Informe um motivo opcional (será exibido ao jogador).'}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={dialogText}
            onChange={(e) => setDialogText(e.target.value)}
            placeholder={
              actionDialog?.action === 'whisper' ? 'Digite a mensagem...' : 'Motivo (opcional)'
            }
            className="text-xs"
          />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setActionDialog(null)}>
              Cancelar
            </Button>
            <Button
              size="sm"
              variant={actionDialog?.action === 'ban' ? 'destructive' : 'default'}
              disabled={
                actionMutation.isPending ||
                (actionDialog?.action === 'whisper' && !dialogText.trim())
              }
              onClick={() => {
                if (!actionDialog) return;
                if (actionDialog.action === 'whisper') {
                  actionMutation.mutate({
                    action: 'whisper',
                    target: actionDialog.playerName,
                    message: dialogText.trim(),
                  });
                } else {
                  actionMutation.mutate({
                    action: actionDialog.action,
                    target: actionDialog.playerName,
                    reason: dialogText.trim() || undefined,
                  });
                }
              }}
            >
              Confirmar (PIN)
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
