import { OverviewLayoutSchema, type OverviewLayout, type OverviewWidget } from '@vmcontrol/shared';
import { findWidget, type WidgetId } from './widget-catalog';

export const SIZE_NAMES = { 1: 'P', 2: 'M', 4: 'G' } as const;

const item = (id: WidgetId, size: OverviewWidget['size']): OverviewWidget => ({ id, size });

export const DEFAULT_WIDGETS: OverviewWidget[] = [
  item('cpu', 1),
  item('memoria', 1),
  item('disco', 1),
  item('carga', 1),
  item('nucleos', 4),
  item('saude', 2),
  item('servicos', 2),
  item('projetos', 2),
  item('alertas', 2),
  item('bancos', 2),
  item('radar', 2),
];

export function resolveWidgets(layout: OverviewLayout | undefined): OverviewWidget[] {
  if (!layout?.widgets) return DEFAULT_WIDGETS;
  return layout.widgets.flatMap((widget) => {
    const info = findWidget(widget.id);
    if (!info) return [];
    return info.sizes.includes(widget.size) ? widget : { ...widget, size: info.sizes[0]! };
  });
}

export function moveWidget(widgets: OverviewWidget[], id: string, to: number): OverviewWidget[] {
  const from = widgets.findIndex((w) => w.id === id);
  if (from < 0 || to < 0 || to >= widgets.length || from === to) return widgets;
  const next = [...widgets];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function toggleWidget(widgets: OverviewWidget[], id: string): OverviewWidget[] {
  if (widgets.some((w) => w.id === id)) return widgets.filter((w) => w.id !== id);
  const info = findWidget(id);
  return info ? [...widgets, { id, size: info.sizes[0]! }] : widgets;
}

export function cycleWidgetSize(widgets: OverviewWidget[], id: string): OverviewWidget[] {
  return widgets.map((w) => {
    if (w.id !== id) return w;
    const sizes = findWidget(id)?.sizes ?? [w.size];
    return { ...w, size: sizes[(sizes.indexOf(w.size) + 1) % sizes.length]! };
  });
}

export function parseStoredLayout(raw: string | null): OverviewLayout | null {
  if (!raw) return null;
  try {
    const parsed = OverviewLayoutSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
