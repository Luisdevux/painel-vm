import type { ReactNode } from 'react';
import { StatusDot } from '@/components/ui/status-dot';
import { cn } from '@/core/utils/cn';

function Item({ sign, children }: { sign: ReactNode; children: ReactNode }) {
  return (
    <li className="flex shrink-0 items-center gap-[7px] whitespace-nowrap">
      {sign}
      {children}
    </li>
  );
}

function Line({ isGuess, hasPulse }: { isGuess?: boolean; hasPulse?: boolean }) {
  return (
    <svg width="34" height="8" aria-hidden="true">
      <path className="map-line" data-guess={isGuess || undefined} d="M0 4H34" />
      {hasPulse && <circle cx="17" cy="4" r="2.6" style={{ fill: 'var(--map-flow)' }} />}
    </svg>
  );
}

export function MapLegend({ hasLines, className }: { hasLines: boolean; className?: string }) {
  return (
    <ul
      aria-label="Legenda do mapa"
      className={cn(
        'map-world flex gap-x-5 gap-y-1.5 overflow-x-auto py-3 text-xs text-muted-foreground sm:flex-wrap',
        className,
      )}
    >
      <Item sign={<StatusDot tone="ok" />}>Funcionando</Item>
      <Item sign={<StatusDot tone="warning" />}>Pede atenção</Item>
      <Item sign={<StatusDot tone="off" />}>Desligado</Item>
      {hasLines && (
        <>
          <Item
            sign={
              <span className="h-[7px] w-[13px] rounded-[1.5px] bg-emerald-500 dark:bg-emerald-400" />
            }
          >
            Um pod
          </Item>
          <Item
            sign={
              <span className="h-3 w-5 rounded-[2px] border border-dashed border-muted-foreground" />
            }
          >
            Fora da VPS
          </Item>
          <Item sign={<Line />}>Ligação confirmada</Item>
          <Item sign={<Line isGuess />}>Ligação deduzida</Item>
          <Item sign={<Line hasPulse />}>Sentido da chamada</Item>
          <Item sign={<span aria-hidden="true">+</span>}>Abre por dentro</Item>
        </>
      )}
    </ul>
  );
}
