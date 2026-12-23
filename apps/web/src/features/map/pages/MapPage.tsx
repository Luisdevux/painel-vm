import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/layout/PageHeader';
import { Notice } from '@/components/shared/Notice';
import { SearchInput } from '@/components/shared/SearchInput';
import { FilterGroup } from '@/components/shared/sections';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { queryKeys } from '@/core/query/query-client';
import { cn } from '@/core/utils/cn';
import { mapApi } from '../api/map-api';
import { LinkDetails } from '../components/LinkDetails';
import { MapCanvas } from '../components/MapCanvas';
import { MapCaption } from '../components/MapCaption';
import { MapLegend } from '../components/MapLegend';
import { MapList } from '../components/MapList';
import { NodeDetails } from '../components/NodeDetails';
import { useMapState } from '../hooks/use-map-state';
import { buildTree, type MapFilter, type MapMode } from '../lib/map-tree';
import '../map.css';

const REFRESH_MS = 30_000;
const PHONE = '(max-width: 767px)';
const ONE_LINE =
  'max-sm:w-full max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:[scrollbar-width:none] max-sm:[&>*]:shrink-0';

const MODES: ReadonlyArray<{ id: MapMode; label: string }> = [
  { id: 'map', label: 'Mapa inteiro' },
  { id: 'levels', label: 'Por níveis' },
  { id: 'list', label: 'Lista' },
];
const FILTERS: ReadonlyArray<{ id: MapFilter; label: string }> = [
  { id: 'all', label: 'Tudo' },
  { id: 'access', label: 'Acesso' },
  { id: 'security', label: 'Segurança' },
  { id: 'data', label: 'Dados e backup' },
  { id: 'deploy', label: 'Deploy' },
  { id: 'warnings', label: 'Avisos' },
];

export function MapPage() {
  const query = useQuery({
    queryKey: queryKeys.map,
    queryFn: mapApi.getMap,
    refetchInterval: REFRESH_MS,
  });
  const map = query.data;
  const tree = useMemo(() => (map ? buildTree(map) : null), [map]);
  const state = useMapState(tree, window.matchMedia(PHONE).matches ? 'list' : 'map');
  const { mode, selected, link, back } = state;
  const isList = mode === 'list';

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) back();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [back]);

  const node = selected ? tree?.nodes.get(selected) : undefined;
  const [from = '', to = ''] = isList ? [] : (link?.split('>') ?? []);
  const edges =
    tree?.edges.filter((e) => tree.isInside(e.from, from) && tree.isInside(e.to, to)) ?? [];

  return (
    <div className="flex flex-col">
      <PageHeader
        title="Mapa da VPS"
        description="Tudo o que roda no servidor e como os serviços se conectam"
        className="mb-3"
      />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pb-3">
        <FilterGroup<MapMode> items={MODES} value={mode} onChange={state.setMode} />
        <FilterGroup<MapFilter>
          items={FILTERS}
          value={state.filter}
          onChange={state.setFilter}
          className={ONE_LINE}
        />
        <SearchInput
          placeholder="Achar no mapa"
          aria-label="Achar no mapa"
          value={state.query}
          onChange={(val) => state.setQuery(val)}
          className="h-8 sm:ml-auto sm:w-52"
        />
      </div>

      {query.isLoading && <Skeleton className="h-[60dvh] w-full" />}
      {query.isError && !map && (
        <Notice
          tone="error"
          title="Não consegui montar o mapa"
          action={
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Tentar de novo
            </Button>
          }
        >
          {query.error.message}
        </Notice>
      )}
      {map && map.unavailable.length > 0 && (
        <div className="pb-3">
          <Notice tone="warning">
            Sem resposta de: {map.unavailable.join(', ')}. O mapa está sem essas partes.
          </Notice>
        </div>
      )}

      {map && tree && (
        <>
          <div
            className={cn(
              'flex border-t',
              isList
                ? 'lg:h-[calc(100dvh-17.5rem)] lg:min-h-[420px] lg:border-b'
                : 'h-[calc(100dvh-17.5rem)] min-h-[420px] border-b',
            )}
          >
            {isList ? (
              <MapList tree={tree} state={state} />
            ) : (
              <MapCanvas
                tree={tree}
                state={state}
                caption={
                  !state.query && (
                    <MapCaption map={map} tree={tree} filter={state.filter} mode={mode} />
                  )
                }
              />
            )}
            {edges.length > 0 ? (
              <LinkDetails
                key={link}
                tree={tree}
                edges={edges}
                from={from}
                to={to}
                state={state}
              />
            ) : (
              node && <NodeDetails key={node.id} tree={tree} node={node} state={state} />
            )}
          </div>
          <MapLegend hasLines={!isList} />
        </>
      )}
    </div>
  );
}
