import type { ReactNode } from 'react';
import { StatusDot, type Tone } from '@/components/ui/status-dot';
import { cn } from '@/core/utils/cn';

const TEXT: Record<Tone, string> = {
  ok: 'text-muted-foreground',
  warning: 'text-amber-600 dark:text-amber-400',
  error: 'text-rose-600 dark:text-rose-400',
  off: 'text-muted-foreground',
};

/** Trecho com título e linha embaixo; o conteúdo são campos, linhas ou texto solto. */
export function DetailSection({
  title,
  count,
  actions,
  children,
  className,
}: {
  title: string;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <div className="flex min-h-8 items-center justify-between gap-3 border-b pb-2">
        <h3 className="text-[15px] font-semibold">
          {title}
          {count !== undefined && (
            <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{count}</span>
          )}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Nome em cinza e valor embaixo. */
export function DetailField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}

/** Linha de lista com ponto de estado, nome, descrição e situação à direita. */
export function DetailRow({
  tone,
  title,
  description,
  status,
}: {
  tone?: Tone;
  title: ReactNode;
  description?: ReactNode;
  status?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 border-b py-3 last:border-b-0">
      {tone && <StatusDot tone={tone} className="mt-1.5" />}
      <div className="min-w-0 flex-1">
        <div className="break-words">{title}</div>
        {description && (
          <div className="mt-0.5 break-words text-[13px] text-muted-foreground">{description}</div>
        )}
      </div>
      {status && (
        <div className={cn('shrink-0 text-right text-[13px] tabular-nums', TEXT[tone ?? 'off'])}>
          {status}
        </div>
      )}
    </div>
  );
}
