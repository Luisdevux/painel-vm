import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTheme } from '@/app/providers/ThemeProvider';
import { InfoTip } from '@/components/ui/info-tip';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/core/utils/cn';

export type Tone = 'ok' | 'warn' | 'bad' | 'off';

const DOT: Record<Tone, string> = {
  ok: 'bg-emerald-500 dark:bg-emerald-400',
  warn: 'bg-amber-500 dark:bg-amber-400',
  bad: 'bg-rose-500 dark:bg-rose-400',
  off: 'border-[1.5px] border-muted-foreground',
};

const TEXT: Record<Tone, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  bad: 'text-rose-600 dark:text-rose-400',
  off: 'text-muted-foreground',
};

export function usageTone(percent: number): Tone | undefined {
  return percent >= 85 ? 'bad' : percent >= 65 ? 'warn' : undefined;
}

export function Bar({ percent, tone }: { percent: number; tone?: Tone }) {
  const { appearance } = useTheme();
  const isClassic =
    appearance.surfaceStyle === 'classic' || appearance.surfaceStyle === 'original';
  const isCompact = appearance.surfaceStyle === 'compact';
  const barStyle = appearance.barStyle;
  const fillClass = tone
    ? DOT[tone]
    : barStyle === 'emerald'
      ? 'bg-emerald-500'
      : barStyle === 'primary'
        ? 'bg-primary'
        : barStyle === 'neutral'
          ? 'bg-foreground/80'
          : isClassic
            ? 'bg-emerald-500'
            : 'bg-foreground/80';
  return (
    <div
      aria-hidden="true"
      className={cn(
        'overflow-hidden rounded-full',
        isClassic ? 'h-2 bg-muted' : isCompact ? 'h-[3px] bg-border' : 'h-[4px] bg-border',
      )}
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none',
          fillClass,
        )}
        style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
      />
    </div>
  );
}

interface MetricProps {
  value: string;
  percent: number;
  tone?: Tone;
  line1: ReactNode;
  line2?: ReactNode;
}

export function Metric({ value, percent, tone, line1, line2 }: MetricProps) {
  const { appearance } = useTheme();
  const style = appearance.surfaceStyle;
  return (
    <div className={cn('flex flex-col', style === 'compact' ? 'gap-1.5' : 'gap-2')}>
      <div
        className={cn(
          'font-mono font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums',
          style === 'minimal'
            ? 'text-[30px]'
            : style === 'compact'
              ? 'text-[22px]'
              : 'text-[26px]',
        )}
      >
        {value}
      </div>
      <Bar percent={percent} tone={tone} />
      <div className={cn('text-foreground/80', style === 'compact' ? 'text-[11px]' : 'text-xs')}>
        {line1}
      </div>
      {line2 && (
        <div className={cn('text-muted-foreground', style === 'compact' ? 'text-[11px]' : 'text-xs')}>
          {line2}
        </div>
      )}
    </div>
  );
}

const CELLS = 'grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-x-6 gap-y-4 pt-3';

export interface Field {
  name: string;
  value: string;
  tone?: Tone;
}

export function Fields({ fields }: { fields: Field[] }) {
  return (
    <dl className={CELLS}>
      {fields.map((field) => (
        <div key={field.name} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">{field.name}</dt>
          <dd
            className={cn(
              'break-words font-mono text-base font-semibold leading-snug tabular-nums',
              field.tone && TEXT[field.tone],
            )}
          >
            {field.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface BarItem {
  name: string;
  value: string;
  percent: number;
  tone?: Tone;
}

export function Bars({ items }: { items: BarItem[] }) {
  return (
    <div className={CELLS}>
      {items.map((item, i) => (
        <div key={`${item.name}-${i}`} className="flex min-w-0 flex-col gap-1.5">
          <div className="flex justify-between gap-2 font-mono text-xs tabular-nums text-muted-foreground">
            <span className="truncate" title={item.name}>
              {item.name}
            </span>
            <span className={cn('shrink-0 text-foreground', item.tone && TEXT[item.tone])}>
              {item.value}
            </span>
          </div>
          <Bar percent={item.percent} tone={item.tone} />
        </div>
      ))}
    </div>
  );
}

export interface Row {
  key?: string;
  name: string;
  detail?: string;
  value: string;
  tone: Tone;
  tip?: string;
  to?: string;
  href?: string;
}

const LINK = 'transition-colors hover:text-foreground hover:underline underline-offset-2';

interface RowsProps {
  rows: Row[];
  more: string;
  limit?: number;
}

export function Rows({ rows, more, limit = 6 }: RowsProps) {
  const { appearance } = useTheme();
  const isCompact = appearance.surfaceStyle === 'compact';
  const hidden = rows.length - limit;
  return (
    <>
      <ul>
        {rows.slice(0, limit).map((row) => (
          <li
            key={row.key ?? row.name}
            className={cn(
              'flex items-center gap-2.5 border-b border-border/60 text-xs last:border-b-0',
              isCompact ? 'py-1.5' : 'py-2.5',
            )}
          >
            <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', DOT[row.tone])} />
            <span className="flex min-w-0 flex-1 flex-wrap gap-x-2">
              <span className="flex min-w-0 max-w-full flex-[0_1_180px] items-center gap-1 font-medium">
                {row.to ? (
                  <Link to={row.to} className={cn('truncate', LINK)}>
                    {row.name}
                  </Link>
                ) : (
                  <span className="truncate" title={row.name}>
                    {row.name}
                  </span>
                )}
                {row.tip && <InfoTip text={row.tip} />}
              </span>
              {row.detail && (
                <span className="min-w-0 flex-[1_1_160px] truncate text-muted-foreground" title={row.detail}>
                  {row.href ? (
                    <a href={row.href} target="_blank" rel="noopener noreferrer" className={LINK}>
                      {row.detail}
                    </a>
                  ) : (
                    row.detail
                  )}
                </span>
              )}
            </span>
            <span
              className={cn(
                'shrink-0 font-mono tabular-nums text-muted-foreground',
                (row.tone === 'warn' || row.tone === 'bad') && TEXT[row.tone],
              )}
            >
              {row.value}
            </span>
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <Link to={more} className={cn('mt-2.5 inline-block text-xs text-muted-foreground', LINK)}>
          Ver mais {hidden}
        </Link>
      )}
    </>
  );
}

export function Shortcuts({ links }: { links: Array<[label: string, to: string]> }) {
  return (
    <div className="flex flex-wrap gap-2 pt-3">
      {links.map(([label, to]) => (
        <Link
          key={label}
          to={to}
          className="rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-accent"
        >
          {label}
        </Link>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="pt-3 text-xs text-muted-foreground">{children}</p>;
}

function RetryLine({ query, children }: { query: UseQueryResult<unknown>; children: ReactNode }) {
  return (
    <p role="status" className="pt-2 text-xs text-muted-foreground">
      {children}{' '}
      <button
        type="button"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
        className="cursor-pointer text-foreground underline underline-offset-2 disabled:opacity-50"
      >
        Tentar de novo
      </button>
    </p>
  );
}

export function Loaded<T>({
  query,
  children,
}: {
  query: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) {
    return (
      <>
        {children(query.data)}
        {query.isError && <RetryLine query={query}>Parou de atualizar.</RetryLine>}
      </>
    );
  }
  if (query.isError) {
    return (
      <RetryLine query={query}>
        {query.error instanceof Error ? query.error.message : 'Não foi possível carregar.'}
      </RetryLine>
    );
  }
  return <Skeleton className="mt-2 h-16 w-full" />;
}
