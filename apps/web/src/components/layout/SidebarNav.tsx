import { ChevronDown, ChevronRight } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/core/utils/cn';
import {
  FIXED_BOTTOM_NAV,
  FIXED_TOP_NAV,
  filterNavSections,
  NAV_SECTIONS,
  type NavItem,
} from './navigation';
import { useSidebarLayout } from './use-sidebar-layout';

interface SidebarNavProps {
  collapsedSections: Record<string, boolean>;
  onToggleSection: (id: string) => void;
  onNavigate: () => void;
  firingCount: number;
  dockerAvailable?: boolean;
}

function SidebarLink({
  item,
  onNavigate,
  firingCount,
}: {
  item: NavItem;
  onNavigate: () => void;
  firingCount: number;
}) {
  const Icon = item.icon;
  const showAlertsBadge = item.path === '/monitoring' && firingCount > 0;
  return (
    <NavLink
      to={item.path}
      end={item.path === '/'}
      onClick={onNavigate}
      title={item.description}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors',
          isActive
            ? 'bg-accent text-accent-foreground'
            : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
        )
      }
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="flex-1 truncate">{item.label}</span>
      {showAlertsBadge && (
        <Badge variant="destructive" className="h-4 px-1.5 font-mono text-[10px]">
          {firingCount}
        </Badge>
      )}
    </NavLink>
  );
}

export function SidebarNav({
  collapsedSections,
  onToggleSection,
  onNavigate,
  firingCount,
  dockerAvailable,
}: SidebarNavProps) {
  const { hidden } = useSidebarLayout();
  const hiddenSet = new Set(hidden);
  const topItems = FIXED_TOP_NAV.filter((i) => !hiddenSet.has(i.path));
  const bottomItems = FIXED_BOTTOM_NAV.filter((i) => !hiddenSet.has(i.path));
  const sections = filterNavSections(NAV_SECTIONS, hidden);

  return (
    <nav aria-label="Navegação principal" className="flex flex-1 flex-col overflow-y-auto px-3 py-3">
      <div className="space-y-0.5 pb-3">
        {topItems.map((item) => (
          <SidebarLink
            key={item.path}
            item={item}
            onNavigate={onNavigate}
            firingCount={firingCount}
          />
        ))}
      </div>

      <div className="flex-1 space-y-3 border-t border-border/50 py-3">
        {sections.map((section) => {
          const isCollapsed = Boolean(collapsedSections[section.id]);
          const isDockerSection = section.id === 'docker';
          return (
            <div key={section.id}>
              <button
                type="button"
                onClick={() => onToggleSection(section.id)}
                aria-expanded={!isCollapsed}
                className="mb-1 flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/85 transition-colors hover:bg-accent/40 hover:text-foreground"
              >
                <span className="flex items-center gap-1.5 truncate">
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3 shrink-0" />
                  ) : (
                    <ChevronDown className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">{section.title}</span>
                </span>
                {isDockerSection && dockerAvailable === false && (
                  <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[9px] lowercase">
                    off
                  </Badge>
                )}
              </button>

              {!isCollapsed && (
                <div className="space-y-0.5 pl-1">
                  {section.items.map((item) => (
                    <SidebarLink
                      key={item.path}
                      item={item}
                      onNavigate={onNavigate}
                      firingCount={firingCount}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="space-y-0.5 border-t border-border/50 pt-3">
        {bottomItems.map((item) => (
          <SidebarLink
            key={item.path}
            item={item}
            onNavigate={onNavigate}
            firingCount={firingCount}
          />
        ))}
      </div>
    </nav>
  );
}
