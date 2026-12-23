import { memo, useState } from 'react';
import type { MapNode } from '@vmcontrol/shared';
import { StatusDot, type Tone } from '@/components/ui/status-dot';
import { cn } from '@/core/utils/cn';
import type { Box } from '../lib/map-layout';
import { PodSquares } from './PodSquares';

interface MapNodeBoxProps {
  node: MapNode;
  box: Box;
  tone: Tone | null;
  isSelected: boolean;
  isDim: boolean;
  isContainer: boolean;
  pods?: MapNode[];
  isFirstDraw: boolean;
  onPick: (id: string) => void;
}

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const WIDE_HEADER = 300;

export const MapNodeBox = memo(function MapNodeBox({
  node,
  box,
  tone,
  isSelected,
  isDim,
  isContainer,
  pods,
  isFirstDraw,
  onPick,
}: MapNodeBoxProps) {
  const [delay] = useState(() => (isFirstDraw ? Math.min(560, box.x * 0.42) : 90));
  const title = (
    <span className="flex min-w-0 items-center gap-[7px]">
      {tone && (
        <StatusDot
          tone={tone}
          className={cn('h-[7px] w-[7px]', tone === 'warning' && 'map-ripple')}
        />
      )}
      <span
        className={cn(
          'truncate text-sm font-medium',
          node.state === 'off' && 'text-muted-foreground',
        )}
      >
        {node.name}
      </span>
      {tone === 'warning' && <span className="sr-only">, pede atenção</span>}
      {tone === 'off' && <span className="sr-only">, desligado</span>}
    </span>
  );

  return (
    <div
      style={{
        left: box.x,
        top: box.y,
        width: box.width,
        height: box.height,
        animationDelay: `${delay}ms`,
      }}
      className={cn(
        'map-box absolute rounded-[5px] border',
        node.external ? 'border-dashed' : '',
        isSelected ? 'border-foreground ring-1 ring-foreground' : 'border-muted-foreground/45',
        box.isOpen ? 'pointer-events-none z-0 bg-muted/40' : 'bg-card',
        !box.isOpen && (isDim ? 'z-0' : 'z-[2]'),
        !box.isOpen && !isSelected && 'hover:border-foreground',
        isDim && 'opacity-[0.22]',
      )}
    >
      {box.isOpen ? (
        <button
          type="button"
          data-node={node.id}
          aria-expanded="true"
          onClick={() => onPick(node.id)}
          className={cn(
            'pointer-events-auto flex h-[46px] w-full cursor-pointer items-center justify-between gap-3 rounded-[5px] px-3 text-left hover:underline hover:underline-offset-[3px]',
            FOCUS,
          )}
        >
          {title}
          {box.width > WIDE_HEADER && (
            <span className="truncate text-xs text-muted-foreground">{node.summary}</span>
          )}
        </button>
      ) : (
        <button
          type="button"
          data-node={node.id}
          aria-expanded={isContainer ? false : undefined}
          onClick={() => onPick(node.id)}
          className={cn(
            'relative flex h-full w-full cursor-pointer flex-col justify-center rounded-[5px] px-3 text-left',
            isContainer && 'pr-6',
            FOCUS,
          )}
        >
          {title}
          <span className="truncate text-xs leading-[1.35] text-muted-foreground">
            {node.summary}
          </span>
          {pods && <PodSquares pods={pods} className="mt-1.5" />}
          {isContainer && (
            <span
              aria-hidden="true"
              className="absolute right-2.5 top-2 text-[15px] leading-none text-muted-foreground"
            >
              +
            </span>
          )}
        </button>
      )}
    </div>
  );
});
