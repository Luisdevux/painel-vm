import type { ReactNode } from 'react';
import { cn } from '@/core/utils/cn';

type NoticeTone = 'info' | 'warning' | 'error' | 'ok';

const TONE_CLASS: Record<NoticeTone, string> = {
  info: 'border-sky-500/40 bg-sky-500/8 text-sky-900 dark:text-sky-200',
  warning: 'border-amber-500/40 bg-amber-500/8 text-amber-900 dark:text-amber-200',
  error: 'border-rose-500/40 bg-rose-500/8 text-rose-900 dark:text-rose-200',
  ok: 'border-emerald-500/40 bg-emerald-500/8 text-emerald-900 dark:text-emerald-200',
};

interface NoticeProps {
  tone?: NoticeTone;
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Notice({ tone = 'info', title, action, children, className }: NoticeProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed',
        TONE_CLASS[tone],
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        {title && <p className="mb-0.5 font-semibold">{title}</p>}
        <div>{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
