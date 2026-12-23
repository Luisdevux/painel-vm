import { cn } from '@/core/utils/cn';

export type Tone = 'ok' | 'warning' | 'error' | 'off';

const DOT_CLASS: Record<Tone, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  error: 'bg-rose-500',
  off: 'border border-muted-foreground/60 bg-transparent',
};

interface StatusDotProps {
  tone: Tone;
  className?: string;
  title?: string;
}

export function StatusDot({ tone, className, title }: StatusDotProps) {
  return (
    <span
      aria-hidden="true"
      title={title}
      className={cn('inline-block h-2 w-2 shrink-0 rounded-full', DOT_CLASS[tone], className)}
    />
  );
}
