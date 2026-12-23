import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/core/utils/cn';

export function FilterGroup<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: ReadonlyArray<{ id: T; label: string; count?: number }>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-3 border-b border-border/70', className)}>
      {items.map((item) => {
        const active = item.id === value;
        return (
          <Button
            key={item.id}
            type="button"
            variant="filter"
            size="sm"
            aria-pressed={active}
            onClick={() => onChange(item.id)}
            className="-mb-px h-8 gap-1.5 text-xs font-medium"
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span className="font-mono text-[11px] tabular-nums opacity-70">{item.count}</span>
            )}
          </Button>
        );
      })}
    </div>
  );
}

export function ListRow({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2 border-b border-border/70 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Meter({ percent, className }: { percent: number; className?: string }) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const color =
    clamped >= 90 ? 'bg-rose-500' : clamped >= 75 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}>
      <div className={cn('h-full rounded-full transition-all', color)} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function EmptyText({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p className={cn('py-6 text-center text-xs text-muted-foreground', className)}>{children}</p>
  );
}
