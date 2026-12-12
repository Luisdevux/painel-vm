import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Pencil, Play, Plus, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CronJob, CronRunResult } from '@vmcontrol/shared';
import { useConfirm } from '@/app/providers/ConfirmProvider';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTablePagination } from '@/components/ui/data-table-pagination';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { QueryErrorCard } from '@/components/ui/query-error-card';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ApiClientError } from '@/core/api/api-client';
import { usePagination } from '@/core/hooks/use-pagination';
import { queryKeys } from '@/core/query/query-client';
import { hostApi } from '../api/host.api';

const PRESETS = [
  { label: 'A cada 5 min', value: '*/5 * * * *' },
  { label: 'A cada 15 min', value: '*/15 * * * *' },
  { label: 'A cada hora', value: '0 * * * *' },
  { label: 'A cada 6h', value: '0 */6 * * *' },
  { label: 'Diário 03:00', value: '0 3 * * *' },
  { label: 'Semanal (Dom 04:00)', value: '0 4 * * 0' },
  { label: 'Ao ligar VM', value: '@reboot' },
];

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export function describeCronExpression(expr: string): string {
  const s = expr.trim();
  if (s === '@reboot') return 'Executa uma vez sempre que a VM reiniciar.';
  if (s === '@hourly') return 'Executa de hora em hora (minuto 0).';
  if (s === '@daily' || s === '@midnight') return 'Executa todo dia à meia-noite (00:00).';
  if (s === '@weekly') return 'Executa todo domingo às 00:00.';
  if (s === '@monthly') return 'Executa no dia 1 de cada mês às 00:00.';
  if (s === '@yearly' || s === '@annually') return 'Executa uma vez por ano (1º de janeiro às 00:00).';

  const parts = s.split(/\s+/);
  if (parts.length !== 5) return 'Expressão cron personalizada (5 campos: min hora dia mês dia-semana).';
  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];

  if (min.startsWith('*/') && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Executa a cada ${min.slice(2)} minuto(s).`;
  }
  if (min === '0' && hour.startsWith('*/') && dom === '*' && mon === '*' && dow === '*') {
    return `Executa a cada ${hour.slice(2)} hora(s), no minuto 00.`;
  }
  if (/^\d+$/.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Executa toda hora no minuto :${min.padStart(2, '0')}.`;
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && mon === '*') {
    const timeStr = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
    if (dow === '*') return `Executa todo dia às ${timeStr}.`;
    if (/^[0-6]$/.test(dow)) {
      const idx = Number(dow);
      const art = idx === 0 || idx === 6 ? 'todo' : 'toda';
      return `Executa ${art} ${WEEKDAYS[idx]} às ${timeStr}.`;
    }
  }
  return `Agendamento personalizado: min=${min}, hora=${hour}, dia=${dom}, mês=${mon}, semana=${dow}.`;
}

export function CronPage() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [schedule, setSchedule] = useState('0 */6 * * *');
  const [command, setCommand] = useState('');
  const [comment, setComment] = useState('');
  const [editingJob, setEditingJob] = useState<CronJob | null>(null);
  const [search, setSearch] = useState('');
  const [lastRun, setLastRun] = useState<{ cmd: string; result: CronRunResult } | null>(null);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: queryKeys.host.cron,
    queryFn: hostApi.getCron,
  });

  const resetForm = () => {
    setSchedule('0 */6 * * *');
    setCommand('');
    setComment('');
    setEditingJob(null);
  };

  const createMutation = useMutation({
    mutationFn: hostApi.createCron,
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.host.cron, updated);
      resetForm();
      toast.success('Cron job criado com sucesso.');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar cron.'),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      index,
      body,
    }: {
      index: number;
      body: Parameters<typeof hostApi.updateCron>[1];
    }) => hostApi.updateCron(index, body),
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.host.cron, updated);
      resetForm();
      toast.success('Cron job atualizado com sucesso.');
    },
    onError: (err) => toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar cron.'),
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
    onSuccess: (updated, idx) => {
      if (editingJob) {
        if (editingJob.index === idx) {
          resetForm();
        } else if (editingJob.index > idx) {
          const shifted = updated.jobs.find((j) => j.index === editingJob.index - 1);
          if (shifted) {
            setEditingJob({ ...editingJob, index: editingJob.index - 1 });
          } else {
            resetForm();
          }
        }
      }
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

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.jobs ?? []).filter(
      (j) =>
        !q ||
        j.command.toLowerCase().includes(q) ||
        j.schedule.toLowerCase().includes(q) ||
        (j.comment ?? '').toLowerCase().includes(q),
    );
  }, [data?.jobs, search]);

  const pagination = usePagination(filteredJobs, { defaultPageSize: 15, resetKey: search });

  const startEdit = (job: CronJob) => {
    setEditingJob(job);
    setSchedule(job.schedule);
    setCommand(job.command);
    setComment(job.comment ?? '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!schedule.trim() || !command.trim()) return;
    const payload = {
      schedule: schedule.trim(),
      command: command.trim(),
      comment: comment.trim() || undefined,
      enabled: editingJob ? editingJob.enabled : true,
    };
    if (editingJob) {
      updateMutation.mutate({ index: editingJob.index, body: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cron & Agendamentos"
        description={`Crie, edite, pause e teste tarefas agendadas da crontab do usuário ${data?.user ?? 'ubuntu'} sem abrir terminal SSH.`}
      />

      <Card className={editingJob ? 'border-amber-500/40' : undefined}>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              {editingJob ? <Pencil className="h-4 w-4 text-amber-500" /> : <Plus className="h-4 w-4" />}
              {editingJob ? `Editando Tarefa (linha #${editingJob.index + 1})` : 'Novo Agendamento (PIN)'}
              <InfoTip text="Sintaxe cron tem 5 campos: minuto (0-59), hora (0-23), dia do mês (1-31), mês (1-12) e dia da semana (0-6, domingo=0). Ou use @reboot." />
            </span>
            {editingJob && (
              <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={resetForm}>
                <X className="h-3.5 w-3.5" /> Cancelar edição
              </Button>
            )}
          </CardTitle>
          <CardDescription>
            Escolha um botão de frequência abaixo ou informe uma expressão cron — veja a tradução em português em tempo real.
          </CardDescription>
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
                  className="h-7 text-xs"
                  onClick={() => setSchedule(p.value)}
                >
                  {p.label}
                </Button>
              ))}
            </div>

            <div className="rounded-md border border-sky-500/25 bg-sky-500/5 px-3 py-2 text-xs text-sky-700 dark:text-sky-300">
              <strong>Quando vai rodar:</strong> {describeCronExpression(schedule)}
            </div>

            <div className="grid gap-2 md:grid-cols-[170px_1fr_1fr_auto]">
              <Input
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
                placeholder="0 */6 * * *"
                aria-label="Expressão Cron"
                className="font-mono text-xs"
              />
              <Input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Comando (ex: /caminho/para/script.sh)"
                aria-label="Comando a executar"
                className="font-mono text-xs"
              />
              <Input
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Descrição amigável (opcional)"
                aria-label="Descrição opcional"
              />
              <Button
                type="submit"
                disabled={createMutation.isPending || updateMutation.isPending || !command.trim()}
              >
                {editingJob ? (
                  <>
                    <Check className="h-4 w-4" /> Atualizar
                  </>
                ) : (
                  'Salvar'
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="flex items-center gap-2">
            <Clock className="h-4 w-4" /> Tarefas Agendadas ({data?.jobs.length ?? 0})
          </CardTitle>
          {(data?.jobs.length ?? 0) > 0 && (
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar tarefas..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          )}
        </CardHeader>
        <CardContent>
          {isError ? (
            <QueryErrorCard
              error={error}
              title="Erro ao carregar tarefas agendadas (crontab)"
              onRetry={() => void refetch()}
              isRetrying={isFetching}
            />
          ) : isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !pagination.pageItems.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {data?.jobs.length
                ? 'Nenhuma tarefa corresponde ao filtro.'
                : 'Nenhum cron job cadastrado para este usuário.'}
            </p>
          ) : (
            <>
              <div className="space-y-2.5">
                {pagination.pageItems.map((job) => (
                  <div
                    key={`${job.index}-${job.raw}`}
                    className="flex flex-col gap-3 rounded-lg border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="info" className="font-mono">
                          {job.schedule}
                        </Badge>
                        {job.comment && <span className="text-xs font-medium">{job.comment}</span>}
                        {!job.enabled && <Badge variant="secondary">Desativado</Badge>}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {describeCronExpression(job.schedule)}
                      </p>
                      <code className="block break-all font-mono text-xs text-foreground/90">
                        {job.command}
                      </code>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Switch
                        checked={job.enabled}
                        aria-label={`Ativar ou desativar cron ${job.comment ?? job.schedule}`}
                        disabled={toggleMutation.isPending || deleteMutation.isPending}
                        onCheckedChange={(checked) =>
                          toggleMutation.mutate({ index: job.index, enabled: checked })
                        }
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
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
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        aria-label="Editar cron job"
                        title="Editar"
                        onClick={() => startEdit(job)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        aria-label="Remover cron job"
                        title="Remover"
                        disabled={deleteMutation.isPending || toggleMutation.isPending}
                        onClick={async () => {
                          if (
                            await confirm({
                              title: 'Remover cron job?',
                              description: `${job.schedule} ${job.command}`,
                            })
                          ) {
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
              <DataTablePagination
                page={pagination.page}
                pageSize={pagination.pageSize}
                total={pagination.total}
                onPageChange={pagination.setPage}
                onPageSizeChange={pagination.setPageSize}
                hideWhenSinglePage
              />
            </>
          )}
        </CardContent>
      </Card>

      {lastRun && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate font-mono">Saída da execução: {lastRun.cmd}</span>
              <Badge variant={lastRun.result.ok ? 'success' : 'destructive'} className="shrink-0">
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
