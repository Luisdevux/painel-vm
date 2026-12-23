import { useState, type ReactNode } from 'react';
import type { K8sDependency, K8sStartPlan, K8sWorkloadRef, StartWorkloadBody } from '@vmcontrol/shared';
import { Notice } from '@/components/shared/Notice';
import { Button } from '@/components/ui/button';
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { buildStartBody, DEFAULT_DISK_GI, dependencyKey, missingKey, type StartIntent } from './start-plan';

const MISSING_LABEL = { pvc: 'disco', secret: 'secret', configmap: 'ConfigMap' } as const;

interface StartPlanFormProps {
  target: K8sWorkloadRef;
  intent: StartIntent;
  plan: K8sStartPlan;
  busy: boolean;
  onStartAll: (body: StartWorkloadBody) => void;
  onOnlyTarget: () => void;
  onCancel: () => void;
}

function usedBy(dep: K8sDependency): string {
  const keys = dep.foundIn.slice(0, 2).join(', ');
  return `usado por ${dep.requiredBy}${keys ? ` em ${keys}` : ''}`;
}

function CheckRow({
  checked,
  onChange,
  title,
  children,
  extra,
}: {
  checked: boolean;
  onChange: () => void;
  title: string;
  children: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/70 py-3">
      <label className="flex min-w-0 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={checked}
          onChange={onChange}
          className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
        />
        <span className="min-w-0 break-words">
          <span className="text-sm font-medium">{title}</span>
          <span className="block text-xs text-muted-foreground">{children}</span>
        </span>
      </label>
      {extra}
    </div>
  );
}

export function StartPlanForm({
  target,
  intent,
  plan,
  busy,
  onStartAll,
  onOnlyTarget,
  onCancel,
}: StartPlanFormProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [diskSizes, setDiskSizes] = useState<Record<string, number>>({});

  const toggle = (key: string) =>
    setSkipped((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const stopped = plan.dependencies.filter((d) => d.state === 'stopped');
  const unhealthy = plan.dependencies.filter((d) => d.state === 'unhealthy');
  const disks = plan.missing.filter((m) => m.kind === 'pvc');
  const configs = plan.missing.filter((m) => m.kind !== 'pvc');

  const body = buildStartBody(plan, intent, skipped, diskSizes);
  const selectable = stopped.length + disks.length > 0;
  const selected = body.dependencies.length + body.disks.length;
  const invalidSize = body.disks.some(
    (d) => !Number.isInteger(d.sizeGi) || d.sizeGi < 1 || d.sizeGi > 50,
  );
  const isRestart = intent.action === 'restart';
  const isApplied = intent.action === 'none';

  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">{target.name} precisa de outros serviços</DialogTitle>
        <DialogDescription>
          {selectable
            ? 'Marque o que pode subir junto. Cada serviço inicia na ordem correta e o próximo aguarda o anterior ficar pronto.'
            : 'Não há serviços parados para ligar, mas os alertas abaixo podem impedir a inicialização.'}
        </DialogDescription>
      </DialogHeader>

      <div className="border-t border-border/70">
        {disks.map((disk) => {
          const key = missingKey(disk);
          return (
            <CheckRow
              key={key}
              checked={!skipped.has(key)}
              onChange={() => toggle(key)}
              title={`Criar o disco ${disk.name}`}
              extra={
                <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    value={diskSizes[key] ?? DEFAULT_DISK_GI}
                    onChange={(e) =>
                      setDiskSizes((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                    }
                    disabled={skipped.has(key)}
                    aria-label={`Tamanho do disco ${disk.name} em GB`}
                    className="h-8 w-16 font-mono text-xs"
                  />
                  GB
                </label>
              }
            >
              Não existe e {disk.requiredBy} depende dele.{' '}
              <span className="text-amber-600 dark:text-amber-400">Começa vazio.</span>
            </CheckRow>
          );
        })}
        {stopped.map((dep) => (
          <CheckRow
            key={dependencyKey(dep)}
            checked={!skipped.has(dependencyKey(dep))}
            onChange={() => toggle(dependencyKey(dep))}
            title={dep.name}
          >
            Desligado{dep.namespace !== target.namespace && ` em ${dep.namespace}`}, {usedBy(dep)}
          </CheckRow>
        ))}
        {unhealthy.map((dep) => (
          <div key={dependencyKey(dep)} className="border-b border-border/70 py-3">
            <Notice tone="warning" title={dep.name}>
              Ligado, mas ainda não pronto; {usedBy(dep)}
            </Notice>
          </div>
        ))}
        {configs.map((item) => (
          <div key={missingKey(item)} className="border-b border-border/70 py-3">
            <Notice tone="error" title={`Falta o ${MISSING_LABEL[item.kind]} ${item.name}`}>
              {item.requiredBy} não inicia sem ele. Crie em Configs, Secrets &amp; Rede.
            </Notice>
          </div>
        ))}
      </div>

      <DialogFooter className="flex-wrap">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {isApplied ? 'Agora não' : 'Cancelar'}
        </Button>
        {!isApplied && (
          <Button
            type="button"
            variant={selectable ? 'outline' : 'default'}
            disabled={busy}
            onClick={onOnlyTarget}
          >
            {isRestart ? 'Reiniciar' : 'Subir'} {selectable ? 'só ele' : 'mesmo assim'}
          </Button>
        )}
        {selectable && (
          <Button
            type="button"
            disabled={busy || selected === 0 || invalidSize}
            onClick={() => onStartAll(body)}
          >
            Subir {isApplied ? 'marcados' : 'junto'} (PIN)
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
