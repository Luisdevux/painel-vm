import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Play, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { CronRunResult } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { hostApi } from '../api/host.api';

const PRESETS = [
  { label: 'A cada 6h', value: '0 */6 * * *' },
  { label: 'Diário 03:00', value: '0 3 * * *' },
  { label: 'A cada 15m', value: '*/15 * * * *' },
  { label: 'Ao iniciar', value: '@reboot' },
];

export function CronPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [schedule, setSchedule] = useState('0 */6 * * *');
  const [command, setCommand] = useState('');
  const [comment, setComment] = useState('');
  const [lastRun, setLastRun] = useState<{ cmd: string; result: CronRunResult } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: queryKeys.host.cron,
    queryFn: hostApi.getCron,
  });

  const createMutation = useMutation({
    mutationFn: hostApi.createCron,
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.host.cron, updated);
      setCommand('');
      setComment('');
      toast.success('Cron job criado com sucesso.');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar cron.'),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ index, enabled }: { index: number; enabled: boolean }) =>
      hostApi.toggleCron(index, { enabled }),
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.host.cron, updated);
      toast.success('Status do cron atualizado.');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar cron.'),
  });

  const deleteMutation = useMutation({
    mutationFn: hostApi.deleteCron,
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.host.cron, updated);
      toast.success('Cron job removido.');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover cron.'),
  });

  const runMutation = useMutation({
    mutationFn: ({ index }: { index: number; cmd: string }) => hostApi.runCron(index),
    onSuccess: (result, vars) => {
      setLastRun({ cmd: vars.cmd, result });
      if (result.ok) toast.success(`Executado em ${result.durationMs}ms.`);
      else toast.error(`Finalizou com código ${result.exitCode}.`);
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao executar cron.'),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!schedule.trim() || !command.trim()) return;
    createMutation.mutate({
      schedule: schedule.trim(),
      command: command.trim(),
      comment: comment.trim() || undefined,
      enabled: true,
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title="Cron & Agendamentos"
        description={`Gerencie a crontab do usuário ${data?.user ?? 'ubuntu'} sem editar manualmente via SSH.`}
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Plus className="h-4 w-4" /> Novo Agendamento (PIN)
          </CardTitle>
          <CardDescription>Use presets rápidos ou escreva uma expressão cron de 5 campos.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <Button
                  key={p.value}
                  type="button"
                  size="sm"
                  variant={schedule === p.value ? 'default' : 'outline'}
                  className="h-7 font-mono text-xs"
                  onClick={() => setSchedule(p.value)}
                >
                  {p.label} ({p.value})
                </Button>
              ))}
            </div>
            <div className="grid gap-2 md:grid-cols-[180px_1fr_1fr_auto]">
              <Input
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
                placeholder="0 */6 * * *"
                className="font-mono text-xs"
              />
              <Input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Comando (ex: /home/ubuntu/script.sh)"
                className="font-mono text-xs"
              />
              <Input
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Descrição opcional"
              />
              <Button type="submit" disabled={createMutation.isPending}>
                Salvar
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-4 w-4" /> Tarefas Agendadas ({data?.jobs.length ?? 0})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !data?.jobs.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Nenhum cron job cadastrado para este usuário.
            </p>
          ) : (
            <div className="space-y-2.5">
              {data.jobs.map((job) => (
                <div
                  key={`${job.index}-${job.raw}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="info" className="font-mono">
                        {job.schedule}
                      </Badge>
                      {job.comment && <span className="text-xs font-medium">{job.comment}</span>}
                      {!job.enabled && <Badge variant="secondary">Desativado</Badge>}
                    </div>
                    <code className="block truncate font-mono text-xs text-muted-foreground">
                      {job.command}
                    </code>
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch
                      checked={job.enabled}
                      disabled={toggleMutation.isPending || deleteMutation.isPending}
                      onCheckedChange={(checked) =>
                        toggleMutation.mutate({ index: job.index, enabled: checked })
                      }
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={runMutation.isPending}
                      onClick={() => runMutation.mutate({ index: job.index, cmd: job.command })}
                      title="Executar agora"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Rodar
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      disabled={deleteMutation.isPending || toggleMutation.isPending}
                      onClick={async () => {
                        if (await confirm({ title: 'Remover cron job?', description: `${job.schedule} ${job.command}` })) {
                          deleteMutation.mutate(job.index);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {lastRun && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between text-sm">
              <span className="font-mono">Saída da execução: {lastRun.cmd}</span>
              <Badge variant={lastRun.result.ok ? 'success' : 'destructive'}>
                exit {lastRun.result.exitCode} · {lastRun.result.durationMs}ms
              </Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="max-h-64 overflow-auto rounded-lg bg-black p-3 font-mono text-xs text-emerald-300">
              {[lastRun.result.stdout, lastRun.result.stderr].filter(Boolean).join('\n') ||
                '(sem saída)'}
            </pre>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
