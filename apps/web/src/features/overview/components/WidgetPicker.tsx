import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { OverviewWidget } from '@vmcontrol/shared';
import { cn } from '@/core/utils/cn';
import { getTabWidgets, WIDGET_SECTIONS } from '../lib/widget-catalog';

interface WidgetPickerProps {
  widgets: OverviewWidget[];
  onToggle: (id: string) => void;
}

export function WidgetPicker({ widgets, onToggle }: WidgetPickerProps) {
  const [sectionName, setSectionName] = useState<string>(WIDGET_SECTIONS[0]!.name);
  const section = WIDGET_SECTIONS.find((s) => s.name === sectionName) ?? WIDGET_SECTIONS[0]!;

  return (
    <section aria-label="Adicionar widgets" className="mt-5 rounded-xl border bg-card px-4 py-3.5">
      <div role="group" aria-label="Seção" className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border/60 text-xs">
        {WIDGET_SECTIONS.map((s) => (
          <button
            key={s.name}
            type="button"
            aria-pressed={s === section}
            onClick={() => setSectionName(s.name)}
            className={cn(
              '-mb-px cursor-pointer border-b-2 py-1.5 font-medium transition-colors',
              s === section
                ? 'border-foreground text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {s.name}
          </button>
        ))}
      </div>

      <div className="mt-3.5 flex flex-col gap-2.5">
        {section.tabs.map((tab) => (
          <div key={tab.name} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="w-full text-xs text-muted-foreground sm:w-[170px]">{tab.name}</span>
            {getTabWidgets(tab).map((widget) => {
              const placed = widgets.some((w) => w.id === widget.id);
              const Icon = placed ? Check : Plus;
              return (
                <button
                  key={widget.id}
                  type="button"
                  aria-pressed={placed}
                  aria-label={`${widget.title}: ${placed ? 'tirar da tela' : 'pôr na tela'}`}
                  onClick={() => onToggle(widget.id)}
                  className={cn(
                    'flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors',
                    placed
                      ? 'bg-muted/50 text-muted-foreground hover:text-foreground'
                      : 'border-muted-foreground/40 hover:border-foreground hover:bg-accent/40',
                  )}
                >
                  <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                  {widget.label}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
