import { useEffect, useRef, useState, type PointerEvent } from 'react';

const EDGE_PX = 70;
const SCROLL_PX = 14;

const widgetAt = (event: globalThis.PointerEvent) =>
  document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest('[data-widget]')
    ?.getAttribute('data-widget') ?? null;

export function useWidgetDrag(onDrop: (id: string, targetId: string) => void) {
  const [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);
  const stop = useRef<AbortController | null>(null);

  useEffect(() => () => stop.current?.abort(), []);

  const start = (event: PointerEvent<HTMLElement>, id: string) => {
    const target = event.target as Element;
    if (event.button !== 0 || target.closest('button')) return;
    if (event.pointerType === 'touch' && !target.closest('[data-drag-handle]')) return;

    stop.current?.abort();
    const controller = new AbortController();
    stop.current = controller;
    const { pointerId } = event;
    let moved = false;

    const finish = () => {
      controller.abort();
      setDrag(null);
    };
    const listen = <K extends 'pointermove' | 'pointerup' | 'pointercancel'>(
      type: K,
      handler: (event: globalThis.PointerEvent) => void,
    ) =>
      document.addEventListener(type, (e) => e.pointerId === pointerId && handler(e), {
        signal: controller.signal,
      });

    listen('pointermove', (e) => {
      moved = true;
      if (e.clientY < EDGE_PX) window.scrollBy(0, -SCROLL_PX);
      else if (e.clientY > window.innerHeight - EDGE_PX) window.scrollBy(0, SCROLL_PX);
      const over = widgetAt(e);
      setDrag((current) => (current?.id === id && current.over === over ? current : { id, over }));
    });
    listen('pointerup', (e) => {
      const over = moved ? widgetAt(e) : null;
      finish();
      if (over && over !== id) onDrop(id, over);
    });
    listen('pointercancel', finish);
    document.addEventListener('keydown', (e) => e.key === 'Escape' && finish(), {
      signal: controller.signal,
    });
  };

  return { draggedId: drag?.id ?? null, overId: drag?.over ?? null, start };
}
