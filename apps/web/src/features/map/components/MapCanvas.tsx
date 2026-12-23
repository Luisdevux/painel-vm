import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useMediaQuery } from '../hooks/use-media-query';
import type { MapStateApi } from '../hooks/use-map-state';
import { useViewport } from '../hooks/use-viewport';
import { computeLayout, showsPods } from '../lib/map-layout';
import {
  classifyLink,
  curveBetween,
  findRelated,
  mergeLinks,
  placeLabels,
  type Highlight,
} from '../lib/map-links';
import { createMatcher, toneOf, type MapTree } from '../lib/map-tree';
import { MapBreadcrumb } from './MapBreadcrumb';
import { MapLines } from './MapLines';
import { MapNodeBox } from './MapNodeBox';

const MARGIN = 34;
const ZOOM_STEP = 1.25;

export function MapCanvas({
  tree,
  state,
  caption,
}: {
  tree: MapTree;
  state: MapStateApi;
  caption: ReactNode;
}) {
  const {
    mode,
    open,
    focus,
    filter,
    query,
    selected,
    link,
    pick,
    pickLink,
    setFocus,
    toggleAll,
    isExpanded,
  } = state;
  const stage = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const isFirstDraw = useRef(true);
  const viewport = useViewport(stage, world);
  const isStill = useMediaQuery('(prefers-reduced-motion: reduce)');

  const layout = useMemo(
    () => computeLayout(tree, mode, new Set(open), focus),
    [tree, mode, open, focus],
  );
  const links = useMemo(() => mergeLinks(tree, layout), [tree, layout]);
  const matches = useMemo(() => createMatcher(tree, filter, query), [tree, filter, query]);
  const chosenLink = links.some((l) => l.key === link) ? link : null;
  const chosenNode = selected && layout.boxes.has(selected) ? selected : null;

  const { related, drawn, labels } = useMemo(() => {
    const highlight: Highlight = {
      link: chosenLink,
      node: chosenNode,
      filter,
      hasQuery: query.trim() !== '',
    };
    const name = (id: string) => tree.nodes.get(id)!.name;
    const all = links.map((l) => ({
      link: l,
      curve: curveBetween(layout.boxes.get(l.from)!, layout.boxes.get(l.to)!),
      title: `${name(l.from)} para ${name(l.to)}: ${l.labels.join(', ')}`,
      ...classifyLink(tree, l, highlight),
    }));
    return {
      related: findRelated(tree, links, highlight),
      drawn: all,
      labels: placeLabels(all.filter((l) => l.isOn)),
    };
  }, [tree, links, layout, chosenLink, chosenNode, filter, query]);

  const latest = useRef({ layout, links });
  latest.current = { layout, links };
  const cameraKey = [mode, open.join(), focus, filter, query, chosenNode, chosenLink].join('|');
  useEffect(() => {
    const aim = (isSmooth: boolean) => {
      const { boxes, width, height } = latest.current.layout;
      const line = latest.current.links.find((l) => l.key === chosenLink);
      viewport.frame({ x: 0, y: 0, width, height }, ZOOM_STEP, MARGIN, isSmooth);
      if (line) {
        const ends = [boxes.get(line.from)!, boxes.get(line.to)!];
        const x = Math.min(...ends.map((b) => b.x));
        const y = Math.min(...ends.map((b) => b.y));
        const right = Math.max(...ends.map((b) => b.x + b.width));
        const bottom = Math.max(...ends.map((b) => b.y + b.height));
        viewport.frame({ x, y, width: right - x, height: bottom - y }, 1.05, 48, isSmooth);
      } else if (chosenNode && mode !== 'levels' && !viewport.isClose()) {
        viewport.frame(boxes.get(chosenNode)!, 1, 40, isSmooth);
      }
    };
    viewport.makeRoom();
    aim(!isFirstDraw.current);
    isFirstDraw.current = false;

    const el = stage.current!;
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - width) < 2) return;
      width = el.clientWidth;
      aim(true);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [cameraKey, chosenLink, chosenNode, mode, viewport]);

  const ids = [...layout.boxes.keys()];
  const linesKey = ids
    .map((id) => `${id}${layout.boxes.get(id)!.x},${layout.boxes.get(id)!.y}`)
    .join();
  const fitAll = () =>
    viewport.frame(
      { x: 0, y: 0, width: layout.width, height: layout.height },
      ZOOM_STEP,
      MARGIN,
      true,
    );

  return (
    <div
      ref={stage}
      onClickCapture={(event) => {
        const isItem = (event.target as Element).closest('[data-node],[data-link]');
        if (isItem && viewport.wasDragged()) event.stopPropagation();
      }}
      className="map-grid relative min-w-0 flex-1 cursor-grab touch-none select-none overflow-hidden scroll-mt-14 data-[dragging]:cursor-grabbing"
    >
      <div ref={world} className="map-world absolute left-0 top-0 origin-top-left">
        {ids.map((id) => {
          const box = layout.boxes.get(id)!;
          const isRelated =
            !related || related.has(id) || (chosenNode !== null && tree.isInside(id, chosenNode));
          return (
            <MapNodeBox
              key={id}
              node={tree.nodes.get(id)!}
              box={box}
              tone={toneOf(tree, id, !box.isOpen)}
              isSelected={chosenNode === id}
              isDim={related ? !isRelated : !matches(id)}
              isContainer={tree.childrenOf(id).length > 0}
              pods={!box.isOpen && showsPods(tree, id) ? tree.podsOf(id) : undefined}
              isFirstDraw={isFirstDraw.current}
              onPick={pick}
            />
          );
        })}
        <MapLines
          key={linesKey}
          links={drawn}
          labels={labels}
          width={layout.width}
          height={layout.height}
          isStill={isStill}
          isFirstDraw={isFirstDraw.current}
          onPick={pickLink}
        />
      </div>

      {mode === 'levels' && focus && <MapBreadcrumb tree={tree} focus={focus} onGo={setFocus} />}

      <p className="pointer-events-none absolute bottom-0 left-0 hidden max-w-[calc(100%-20rem)] bg-background/95 px-2 py-2 pr-3 text-xs text-muted-foreground lg:block">
        {caption}
      </p>
      <div className="absolute bottom-0 right-0 flex items-center bg-background/95 pl-2">
        {mode === 'map' && (
          <Button variant="ghost" size="sm" onClick={toggleAll}>
            {isExpanded ? 'Fechar tudo' : 'Abrir tudo'}
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-label="Afastar"
          onClick={() => viewport.zoomBy(1 / ZOOM_STEP, undefined, true)}
        >
          −
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Aproximar"
          onClick={() => viewport.zoomBy(ZOOM_STEP, undefined, true)}
        >
          +
        </Button>
        <Button variant="ghost" size="sm" onClick={fitAll}>
          Enquadrar
        </Button>
      </div>
    </div>
  );
}
