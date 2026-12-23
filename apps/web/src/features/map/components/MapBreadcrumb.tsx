import type { MapTree } from '../lib/map-tree';

export function MapBreadcrumb({
  tree,
  focus,
  onGo,
}: {
  tree: MapTree;
  focus: string;
  onGo: (id: string | null) => void;
}) {
  const path = [null, ...tree.ancestorsOf(focus).reverse(), focus];
  return (
    <nav
      aria-label="Nível"
      className="absolute left-0 top-0 flex flex-wrap items-center gap-x-2 rounded-br bg-background/90 px-2 pr-3 text-xs backdrop-blur"
    >
      {path.map((id, index) => (
        <span key={id ?? 'contexto'} className="flex items-center gap-x-2">
          {index > 0 && <span className="text-muted-foreground">/</span>}
          <button
            type="button"
            onClick={() => onGo(id)}
            aria-current={id === focus ? 'page' : undefined}
            className="min-h-8 cursor-pointer text-muted-foreground hover:text-foreground aria-[current]:text-foreground"
          >
            {id ? tree.nodes.get(id)?.name : 'Contexto'}
          </button>
        </span>
      ))}
    </nav>
  );
}
