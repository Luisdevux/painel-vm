import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';

interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.5;
const DRAG_START = 5;
const CLOSE_ENOUGH = 0.82;
const clamp = (zoom: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));

export function useViewport(
  stage: RefObject<HTMLDivElement | null>,
  world: RefObject<HTMLDivElement | null>,
) {
  const camera = useRef({ x: 0, y: 0, zoom: 1 });
  const hasDragged = useRef(false);

  const apply = useCallback(
    (isSmooth: boolean) => {
      const el = world.current;
      if (!el) return;
      el.classList.toggle('map-glide', isSmooth);
      const { x, y, zoom } = camera.current;
      el.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    },
    [world],
  );

  const makeRoom = useCallback(() => {
    const sheet = document.querySelector('[data-map-sheet]');
    if (sheet && getComputedStyle(sheet).position === 'fixed') {
      stage.current?.scrollIntoView({ block: 'start' });
    }
  }, [stage]);

  const freeArea = useCallback(() => {
    const rect = stage.current!.getBoundingClientRect();
    const sheet = document.querySelector('[data-map-sheet]');
    const top =
      sheet && getComputedStyle(sheet).position === 'fixed'
        ? sheet.getBoundingClientRect().top
        : null;
    return {
      width: rect.width,
      height: top === null ? rect.height : Math.max(160, Math.min(rect.height, top - rect.top)),
    };
  }, [stage]);

  const frame = useCallback(
    (area: Area, maxZoom: number, margin: number, isSmooth: boolean) => {
      if (!stage.current) return;
      const { width, height } = freeArea();
      if (!width || !height || !area.width) return;
      const zoom = Math.min(
        (width - margin * 2) / area.width,
        (height - margin * 2) / area.height,
        maxZoom,
      );
      camera.current = {
        zoom,
        x: width / 2 - (area.x + area.width / 2) * zoom,
        y: height / 2 - (area.y + area.height / 2) * zoom,
      };
      apply(isSmooth);
    },
    [apply, freeArea, stage],
  );

  const zoomBy = useCallback(
    (factor: number, at?: { x: number; y: number }, isSmooth = false) => {
      if (!stage.current) return;
      const rect = stage.current.getBoundingClientRect();
      const point = at ?? { x: rect.width / 2, y: rect.height / 2 };
      const { x, y, zoom } = camera.current;
      const next = clamp(zoom * factor);
      camera.current = {
        zoom: next,
        x: point.x - ((point.x - x) * next) / zoom,
        y: point.y - ((point.y - y) * next) / zoom,
      };
      apply(isSmooth);
    },
    [apply, stage],
  );

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const pointers = new Map<number, { x: number; y: number; startX: number; startY: number }>();

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomBy(Math.exp(-event.deltaY * 0.0015), {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    };
    const onDown = (event: PointerEvent) => {
      hasDragged.current = false;
      const { clientX: x, clientY: y } = event;
      pointers.set(event.pointerId, { x, y, startX: x, startY: y });
    };
    const onMove = (event: PointerEvent) => {
      const pointer = pointers.get(event.pointerId);
      if (!pointer) return;
      const { clientX: x, clientY: y } = event;
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      if (other) {
        const rect = el.getBoundingClientRect();
        const before = Math.hypot(pointer.x - other.x, pointer.y - other.y) || 1;
        hasDragged.current = true;
        zoomBy(Math.hypot(x - other.x, y - other.y) / before, {
          x: (x + other.x) / 2 - rect.left,
          y: (y + other.y) / 2 - rect.top,
        });
      } else {
        if (Math.hypot(x - pointer.startX, y - pointer.startY) > DRAG_START) {
          hasDragged.current = true;
          el.dataset.dragging = '';
        }
        if (hasDragged.current) {
          camera.current.x += x - pointer.x;
          camera.current.y += y - pointer.y;
          apply(false);
        }
      }
      pointer.x = x;
      pointer.y = y;
    };
    const onUp = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      delete el.dataset.dragging;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [apply, stage, zoomBy]);

  return useMemo(
    () => ({
      frame,
      makeRoom,
      zoomBy,
      isClose: () => camera.current.zoom > CLOSE_ENOUGH,
      wasDragged: () => hasDragged.current,
    }),
    [frame, makeRoom, zoomBy],
  );
}
