import { useState, type FormEvent } from 'react';
import { ExternalLink, Globe, Play, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/core/utils/cn';
import { formatDateTime } from '@/core/utils/format';
import {
  useCreateHealthCheckMutation,
  useDeleteHealthCheckMutation,
  useHealthChecks,
  useRunHealthChecksMutation,
} from '../hooks/use-monitoring';

export function HealthChecksPanel() {
  const { data, isLoading } = useHealthChecks();
  const runNow = useRunHealthChecksMutation();
  const createTarget = useCreateHealthCheckMutation();
  const deleteTarget = useDeleteHealthCheckMutation();

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) return;
    createTarget.mutate(
      { name: name.trim(), url: url.trim(), enabled: true },
      {
        onSuccess: () => {
          setName('');
          setUrl('');
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-emerald-500" />
            Health-Checks HTTP (Domínios & APIs)
          </CardTitle>
          <CardDescription>
            Sondagem periódica a cada 60s com histórico persistido no MongoDB Atlas (TTL 14d).
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={data?.source === 'mongodb' ? 'success' : 'secondary'} className="font-mono">
            {data?.source ?? '—'}
          </Badge>
          <Button
            size="sm"
            variant="outline"
            disabled={runNow.isPending}
            onClick={() => runNow.mutate()}
          >
            <Play className="h-3.5 w-3.5" />
            {runNow.isPending ? 'Testando...' : 'Testar Agora'}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleSubmit} className="grid gap-2 sm:grid-cols-[1fr_1.6fr_auto]">
          <Input
            placeholder="Nome (ex: RotaRDV QA)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            placeholder="https://subdominio.luisfelipe.dpdns.org"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="font-mono text-xs"
          />
          <Button type="submit" size="sm" className="h-9" disabled={createTarget.isPending}>
            <Plus className="h-4 w-4" /> Adicionar
          </Button>
        </form>

        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : !data?.targets.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Nenhum endpoint cadastrado.
          </p>
        ) : (
          <div className="space-y-3">
            {data.targets.map((target) => {
              const ok = target.latest?.ok ?? null;
              return (
                <div
                  key={target.id}
                  className="rounded-lg border p-3.5 transition-colors hover:bg-muted/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'h-2.5 w-2.5 rounded-full',
                            ok === true
                              ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                              : ok === false
                                ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.7)]'
                                : 'bg-muted-foreground',
                          )}
                        />
                        <span className="font-medium">{target.name}</span>
                        {target.latest?.statusCode && (
                          <Badge variant={ok ? 'success' : 'destructive'} className="font-mono text-[10px]">
                            HTTP {target.latest.statusCode}
                          </Badge>
                        )}
                      </div>
                      <a
                        href={target.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground"
                      >
                        {target.url}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>

                    <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                      <div className="text-right">
                        <div className="font-semibold">
                          {target.latest ? `${target.latest.latencyMs} ms` : '—'}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          Uptime: {target.uptime24hPercent !== null ? `${target.uptime24hPercent}%` : '—'}
                        </div>
                      </div>
                      {data.source === 'mongodb' && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          onClick={() => deleteTarget.mutate(target.id)}
                          title="Remover endpoint"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Mini status bar dos últimos checks */}
                  {target.history.length > 0 && (
                    <div className="mt-3 flex items-center gap-1">
                      {target.history.map((sample, idx) => (
                        <div
                          key={`${sample.ts}-${idx}`}
                          title={`${formatDateTime(sample.ts)} · ${sample.ok ? 'OK' : 'FALHA'} · ${sample.statusCode ?? 'err'} · ${sample.latencyMs}ms`}
                          className={cn(
                            'h-4 flex-1 rounded-xs transition-opacity hover:opacity-80',
                            sample.ok ? 'bg-emerald-500/80' : 'bg-rose-500/80',
                          )}
                        />
                      ))}
                    </div>
                  )}

                  {target.latest?.error && (
                    <p className="mt-2 font-mono text-[11px] text-rose-400">
                      Último erro: {target.latest.error}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
