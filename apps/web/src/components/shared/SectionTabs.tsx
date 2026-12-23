import type { ReactNode } from 'react';
import { useSectionTab } from '@/core/hooks/use-section-tab';
import { cn } from '@/core/utils/cn';

export interface SectionTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  content: ReactNode;
}

interface SectionTabsProps<T extends string> {
  tabs: ReadonlyArray<SectionTabItem<T>>;
  defaultTab?: T;
  paramName?: string;
  lazy?: boolean;
  className?: string;
}

export function SectionTabs<T extends string>({
  tabs,
  defaultTab,
  paramName = 'secao',
  lazy = false,
  className,
}: SectionTabsProps<T>) {
  const ids = tabs.map((t) => t.id);
  const fallback = defaultTab ?? ids[0]!;
  const [active, setActive] = useSectionTab<T>(ids, fallback, paramName);

  return (
    <div className={cn('space-y-4', className)}>
      <div
        role="tablist"
        className="flex items-center gap-4 overflow-x-auto border-b border-border"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === active;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActive(tab.id)}
              className={cn(
                '-mb-px shrink-0 whitespace-nowrap border-b-2 pb-2.5 pt-1 text-sm font-medium transition-colors cursor-pointer',
                isActive
                  ? 'border-foreground text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span className="ml-1.5 font-mono text-[11px] tabular-nums opacity-70">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tabs.map((tab) => {
        const isActive = tab.id === active;
        if (lazy && !isActive) return null;
        return (
          <div key={tab.id} role="tabpanel" hidden={!isActive}>
            {tab.content}
          </div>
        );
      })}
    </div>
  );
}
