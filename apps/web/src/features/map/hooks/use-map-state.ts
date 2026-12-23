import { useCallback, useState } from 'react';
import {
  containersOf,
  findByName,
  warningIds,
  type MapFilter,
  type MapMode,
  type MapTree,
} from '../lib/map-tree';

interface MapState {
  mode: MapMode;
  open: string[];
  focus: string | null;
  filter: MapFilter;
  query: string;
  selected: string | null;
  link: string | null;
}

const OPEN_AT_START = ['vps', 'cf'];
const merge = (a: string[], b: string[]) => [...new Set([...a, ...b])];

export function useMapState(tree: MapTree | null, initialMode: MapMode) {
  const [state, setState] = useState<MapState>({
    mode: initialMode,
    open: OPEN_AT_START,
    focus: null,
    filter: 'all',
    query: '',
    selected: null,
    link: null,
  });
  const update = useCallback(
    (change: (state: MapState, tree: MapTree) => Partial<MapState>) =>
      setState((current) => (tree ? { ...current, ...change(current, tree) } : current)),
    [tree],
  );

  const setMode = useCallback(
    (mode: MapMode) =>
      update((s, t) => ({
        mode,
        link: null,
        focus:
          mode === 'levels' && s.selected && t.childrenOf(s.selected).length > 0
            ? s.selected
            : null,
      })),
    [update],
  );

  const setFilter = useCallback(
    (filter: MapFilter) =>
      update((s, t) => ({
        filter,
        query: '',
        selected: null,
        link: null,
        open: filter === 'warnings' ? merge(s.open, containersOf(t, warningIds(t))) : s.open,
      })),
    [update],
  );

  const setQuery = useCallback(
    (query: string) =>
      update((s, t) => ({
        query,
        selected: null,
        link: null,
        open: merge(s.open, containersOf(t, findByName(t, query))),
      })),
    [update],
  );

  const pick = useCallback(
    (id: string) =>
      update((s, t) => {
        const isContainer = t.childrenOf(id).length > 0;
        const wasSelected = s.selected === id;
        if (s.mode === 'levels' && isContainer && id !== s.focus) {
          return { focus: id, selected: id, link: null };
        }
        if (s.mode === 'levels' || !isContainer) {
          return { selected: wasSelected ? null : id, link: null };
        }
        if (!s.open.includes(id)) return { open: [...s.open, id], selected: id, link: null };
        if (!wasSelected) return { selected: id, link: null };
        return { open: s.open.filter((o) => !t.isInside(o, id)), selected: null, link: null };
      }),
    [update],
  );

  const reveal = useCallback(
    (id: string) =>
      update((s, t) => ({
        selected: id,
        link: null,
        open: merge(s.open, t.ancestorsOf(id)),
        focus: s.mode === 'levels' ? (t.ancestorsOf(id)[0] ?? null) : s.focus,
      })),
    [update],
  );

  const pickLink = useCallback(
    (key: string) => update((s) => ({ link: s.link === key ? null : key, selected: null })),
    [update],
  );
  const setFocus = useCallback(
    (focus: string | null) => update(() => ({ focus, selected: null, link: null })),
    [update],
  );
  const collapse = useCallback(
    (id: string) =>
      update((s, t) => ({ open: s.open.filter((o) => !t.isInside(o, id)), selected: null })),
    [update],
  );
  const close = useCallback(() => update(() => ({ selected: null, link: null })), [update]);
  const toggleAll = useCallback(
    () =>
      update((s, t) => ({
        selected: null,
        link: null,
        open:
          s.open.length > OPEN_AT_START.length
            ? OPEN_AT_START
            : [...t.nodes.keys()].filter(
                (id) => t.childrenOf(id).some((c) => t.childrenOf(c).length > 0) || id === 'cf',
              ),
      })),
    [update],
  );
  const back = useCallback(
    () =>
      update((s, t) => {
        if (s.link || s.selected) return { link: null, selected: null };
        if (s.mode === 'levels' && s.focus) return { focus: t.nodes.get(s.focus)?.parent ?? null };
        return {};
      }),
    [update],
  );

  return {
    ...state,
    isExpanded: state.open.length > OPEN_AT_START.length,
    setMode,
    setFilter,
    setQuery,
    pick,
    reveal,
    pickLink,
    setFocus,
    collapse,
    close,
    toggleAll,
    back,
  };
}

export type MapStateApi = ReturnType<typeof useMapState>;
