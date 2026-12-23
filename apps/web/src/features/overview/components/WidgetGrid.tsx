import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { ChevronLeft, ChevronRight, GripVertical, Minus } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { OverviewSurfaceStyle, OverviewWidget } from '@vmcontrol/shared';
import { useTheme } from '@/app/providers/ThemeProvider';
import { InfoTip } from '@/components/ui/info-tip';
import { cn } from '@/core/utils/cn';
import { useWidgetDrag } from '../hooks/use-widget-drag';
import { cycleWidgetSize, moveWidget, SIZE_NAMES, toggleWidget } from '../lib/overview-layout';
import { findWidget, type WidgetInfo } from '../lib/widget-catalog';
import { WIDGET_CONTENT } from '../widgets/registry';

const SPAN = {
  1: 'col-span-1',
  2: 'col-span-2',
  4: 'col-span-2 min-[901px]:col-span-4',
} as const;

const GRID_STYLE: Record<OverviewSurfaceStyle, string> = {
  cards: 'mt-5 gap-3.5 min-[901px]:gap-4',
  original: 'mt-5 gap-4 min-[901px]:gap-4',
  classic: 'mt-5 gap-4 min-[901px]:gap-4',
  minimal: 'mt-6 gap-x-6 gap-y-7',
  glass: 'mt-5 gap-3.5 min-[901px]:gap-4',
  compact: 'mt-4 gap-2.5',
};

const CARD_STYLE: Record<OverviewSurfaceStyle, string> = {
  cards: 'rounded-xl border bg-card p-4',
  original: 'rounded-xl border bg-card p-4 shadow-xs',
  classic: 'rounded-xl border bg-card p-4 shadow-xs',
  minimal: 'border-0 bg-transparent p-1',
  glass:
    'relative overflow-hidden rounded-xl border border-foreground/10 bg-card/70 p-4 shadow-sm backdrop-blur-md before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/50 before:to-transparent',
  compact: 'rounded-lg border bg-card p-3',
};

function WidgetBody({ info, surfaceStyle }: { info: WidgetInfo; surfaceStyle: OverviewSurfaceStyle }) {
  const Content = WIDGET_CONTENT[info.id as keyof typeof WIDGET_CONTENT];
  if (!Content) return null;
  const title = (
    <Link to={info.path} className="transition-colors hover:text-foreground hover:underline underline-offset-2">
      {info.title}
    </Link>
  );
  if (info.metric) {
    return (
      <>
        <h2
          className={cn(
            'mb-2 flex min-h-5 items-center gap-1 text-xs font-medium text-muted-foreground',
            surfaceStyle === 'classic' && 'justify-between uppercase tracking-wider',
            surfaceStyle === 'minimal' && 'border-b border-border/50 pb-1.5',
            surfaceStyle === 'compact' && 'mb-1.5 text-[11px]',
          )}
        >
          <span className="flex items-center gap-1">
            {title}
            {info.tip && <InfoTip text={info.tip} />}
          </span>
          {surfaceStyle === 'classic' && (
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-primary/70" />
          )}
        </h2>
        <Content />
      </>
    );
  }
  return (
    <>
      <h2
        className={cn(
          'border-b border-border/70 pb-2.5 text-sm font-semibold',
          surfaceStyle === 'classic' && 'flex items-center justify-between uppercase tracking-wide text-xs text-muted-foreground',
          surfaceStyle === 'minimal' && 'border-border/50 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground',
          surfaceStyle === 'compact' && 'pb-1.5 text-xs font-semibold',
        )}
      >
        {title}
        {surfaceStyle === 'classic' && (
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary/60" />
        )}
      </h2>
      <Content />
    </>
  );
}

function ToolButton({ label, className, ...props }: ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-35',
        className,
      )}
      {...props}
    />
  );
}

interface WidgetGridProps {
  widgets: OverviewWidget[];
  editing: boolean;
  onChange: (widgets: OverviewWidget[]) => void;
}

export function WidgetGrid({ widgets, editing, onChange }: WidgetGridProps) {
  const { appearance } = useTheme();
  const surfaceStyle = appearance.surfaceStyle;
  const gridRef = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ id: string; action: string } | null>(null);
  const [message, setMessage] = useState('');

  const move = (id: string, to: number) => {
    const next = moveWidget(widgets, id, to);
    if (next === widgets) return;
    onChange(next);
    setMessage(`${findWidget(id)?.title}: posição ${to + 1} de ${widgets.length}`);
  };
  const drag = useWidgetDrag((id, target) => move(id, widgets.findIndex((w) => w.id === target)));

  useLayoutEffect(() => {
    if (!refocus.current) return;
    const { id, action } = refocus.current;
    refocus.current = null;
    const widget = gridRef.current?.querySelector(`[data-widget="${id}"]`);
    const button = widget?.querySelector<HTMLButtonElement>(`[data-action="${action}"]:not(:disabled)`);
    (button ?? widget?.querySelector<HTMLButtonElement>('[data-action="size"]'))?.focus();
  }, [widgets]);

  const step = (id: string, to: number, action: string) => {
    refocus.current = { id, action };
    move(id, to);
  };

  return (
    <>
      <div
        ref={gridRef}
        className={cn(
          'grid grid-cols-2 items-stretch min-[901px]:grid-cols-4',
          GRID_STYLE[surfaceStyle],
        )}
      >
        {widgets.map((widget, index) => {
          const info = findWidget(widget.id);
          if (!info) return null;
          const isTarget = drag.overId === widget.id && drag.draggedId !== widget.id;
          return (
            <section
              key={widget.id}
              data-widget={widget.id}
              aria-label={info.title}
              onPointerDown={editing ? (e) => drag.start(e, widget.id) : undefined}
              className={cn(
                'min-w-0 transition-colors',
                CARD_STYLE[surfaceStyle],
                SPAN[widget.size],
                editing && 'cursor-grab select-none rounded-xl border border-dashed bg-card p-3',
                editing && (isTarget ? 'border-solid border-foreground' : 'border-muted-foreground/50'),
                drag.draggedId === widget.id && 'cursor-grabbing opacity-40',
              )}
            >
              {editing && (
                <div className="-mr-1.5 -mt-1 mb-2 flex items-center gap-0.5">
                  <span
                    data-drag-handle
                    title="Arraste para mover"
                    className="flex h-7 min-w-[18px] flex-1 touch-none items-center text-muted-foreground"
                  >
                    <GripVertical aria-hidden="true" className="h-4 w-4" />
                  </span>
                  <ToolButton
                    label={`Mover ${info.title} para trás`}
                    data-action="back"
                    disabled={index === 0}
                    onClick={() => step(widget.id, index - 1, 'back')}
                  >
                    <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
                  </ToolButton>
                  <ToolButton
                    label={`Mover ${info.title} para a frente`}
                    data-action="forward"
                    disabled={index === widgets.length - 1}
                    onClick={() => step(widget.id, index + 1, 'forward')}
                  >
                    <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </ToolButton>
                  <ToolButton
                    label={`Mudar largura de ${info.title} (agora ${SIZE_NAMES[widget.size]})`}
                    data-action="size"
                    className="text-xs font-semibold"
                    onClick={() => onChange(cycleWidgetSize(widgets, widget.id))}
                  >
                    {SIZE_NAMES[widget.size]}
                  </ToolButton>
                  <ToolButton
                    label={`Remover ${info.title}`}
                    onClick={() => onChange(toggleWidget(widgets, widget.id))}
                  >
                    <Minus aria-hidden="true" className="h-3.5 w-3.5" />
                  </ToolButton>
                </div>
              )}
              <div inert={editing}>
                <WidgetBody info={info} surfaceStyle={surfaceStyle} />
              </div>
            </section>
          );
        })}
      </div>
      <p aria-live="polite" className="sr-only">
        {message}
      </p>
    </>
  );
}
