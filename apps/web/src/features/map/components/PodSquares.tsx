import type { MapNode } from '@vmcontrol/shared';
import { cn } from '@/core/utils/cn';

const MAX = 9;
const SQUARE = 'h-[7px] w-[13px] rounded-[1.5px]';

export function PodSquares({ pods, className }: { pods: MapNode[]; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('flex items-center gap-1', className)}>
      {pods.slice(0, MAX).map((pod, index) => (
        <span
          key={pod.id}
          style={{ animationDelay: `${-((index * 0.47 + pod.id.length * 0.31) % 4.5)}s` }}
          className={cn(
            SQUARE,
            pod.state === 'off' && 'border border-muted-foreground',
            pod.state === 'ok' && 'map-pod bg-emerald-500 dark:bg-emerald-400',
            pod.state === 'warning' && 'map-pod bg-amber-500 dark:bg-amber-400',
          )}
        />
      ))}
      {pods.length > MAX && (
        <span className="text-[11px] leading-none text-muted-foreground">+{pods.length - MAX}</span>
      )}
    </span>
  );
}
