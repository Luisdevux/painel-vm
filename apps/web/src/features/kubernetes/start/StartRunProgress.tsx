import type { K8sStartRun } from '@vmcontrol/shared';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { StatusDot, type Tone } from '@/components/ui/status-dot';
import { cn } from '@/core/utils/cn';

type StepStatus = K8sStartRun['steps'][number]['status'];

const STEP: Record<StepStatus, { tone: Tone; label: string }> = {
  pending: { tone: 'off', label: 'Na fila' },
  running: { tone: 'warning', label: 'Em andamento' },
  done: { tone: 'ok', label: 'Pronto' },
  failed: { tone: 'error', label: 'Falhou' },
};

const TITLE: Record<K8sStartRun['status'], string> = {
  running: 'Subindo dependências',
  done: 'Tudo ligado',
  failed: 'Partida interrompida',
};

export function StartRunProgress({ run, onClose }: { run: K8sStartRun; onClose: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{TITLE[run.status]}</DialogTitle>
        <DialogDescription>
          {run.status === 'running'
            ? 'Você pode fechar esta janela: o processo continua no servidor e você será avisado ao concluir.'
            : run.status === 'done'
              ? 'O último serviço pode levar alguns segundos para responder.'
              : 'Os serviços já iniciados permanecem ligados. As etapas seguintes não rodaram.'}
        </DialogDescription>
      </DialogHeader>
      <ol className="border-t border-border/70" aria-live="polite">
        {run.steps.map((step, i) => (
          <li key={i} className="flex items-start gap-3 border-b border-border/70 py-3">
            <StatusDot
              tone={STEP[step.status].tone}
              className={cn('mt-1.5', step.status === 'running' && 'motion-safe:animate-pulse')}
            />
            <div className="min-w-0 break-words">
              <p
                className={cn(
                  'text-sm font-medium',
                  step.status === 'pending' && 'text-muted-foreground',
                )}
              >
                {step.label}
              </p>
              <p className="text-xs text-muted-foreground">{step.detail ?? STEP[step.status].label}</p>
            </div>
          </li>
        ))}
      </ol>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Fechar
        </Button>
      </DialogFooter>
    </>
  );
}
