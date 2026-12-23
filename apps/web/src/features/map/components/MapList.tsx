import { StatusDot } from '@/components/ui/status-dot';
import { cn } from '@/core/utils/cn';
import type { MapStateApi } from '../hooks/use-map-state';
import { createMatcher, toneOf, type MapTree } from '../lib/map-tree';

export function MapList({ tree, state }: { tree: MapTree; state: MapStateApi }) {
  const matches = createMatcher(tree, state.filter, state.query);

  const renderRow = (id: string, depth: number) => {
    const node = tree.nodes.get(id)!;
    const isContainer = tree.childrenOf(id).length > 0;
    const isOpen = isContainer && state.open.includes(id);
    const isSelected = state.selected === id;
    const tone = toneOf(tree, id, true);
    return (
      <li key={id}>
        <button
          type="button"
          data-node={id}
          onClick={() => state.pick(id)}
          aria-expanded={isContainer ? isOpen : undefined}
          aria-current={isSelected || undefined}
          style={{ paddingLeft: depth * 18 }}
          className={cn(
            'group flex min-h-11 w-full cursor-pointer items-center gap-2.5 border-b text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
            !matches(id) && 'opacity-40',
          )}
        >
          {tone ? <StatusDot tone={tone} /> : <span className="w-2 shrink-0" />}
          <span
            className={cn(
              'truncate group-hover:underline group-hover:underline-offset-[3px]',
              isSelected && 'font-medium',
            )}
          >
            {node.name}
          </span>
          <span className="ml-auto max-w-[50%] truncate text-xs text-muted-foreground">
            {node.summary}
          </span>
          <span aria-hidden="true" className="w-3 shrink-0 text-center text-muted-foreground">
            {isContainer && (isOpen ? '−' : '+')}
          </span>
        </button>
        {isOpen && <ul>{tree.childrenOf(id).map((child) => renderRow(child, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <ul aria-label="Itens da VPS" className="min-w-0 flex-1 overflow-y-auto lg:pr-5">
      {tree.childrenOf(null).map((id) => renderRow(id, 0))}
    </ul>
  );
}
