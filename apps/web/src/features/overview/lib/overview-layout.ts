import {
  OverviewLayoutSchema,
  type BorderRadius,
  type ColorPalette,
  type OverviewLayout,
  type OverviewSurfaceStyle,
  type OverviewWidget,
} from '@vmcontrol/shared';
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

export interface OverviewPreset {
  id: 'original' | 'classic' | 'balanced' | 'minimal' | 'noc' | 'apps';
  name: string;
  description: string;
  surfaceStyle: OverviewSurfaceStyle;
  palette?: ColorPalette;
  radius?: BorderRadius;
  widgets: OverviewWidget[];
}

export const OVERVIEW_PRESETS: ReadonlyArray<OverviewPreset> = [
  {
    id: 'original',
    name: 'Original VM Control',
    description: 'Visual exato de antes: cores Zinc, faixa de saúde, cards com ícones, RX/TX e barrinhas verdes.',
    surfaceStyle: 'original',
    palette: 'original',
    radius: 'default',
    widgets: [
      item('saude-rapida', 4),
      item('oracle', 4),
      item('cpu', 1),
      item('memoria', 1),
      item('disco', 1),
      item('carga', 1),
      item('nucleos', 4),
      item('saude', 2),
      item('servicos', 2),
    ],
  },
  {
    id: 'classic',
    name: 'Clássico Modular',
    description: 'Visual clássico em widgets arrastáveis e redimensionáveis com barrinhas grossas.',
    surfaceStyle: 'classic',
    widgets: [
      item('saude-rapida', 4),
      item('oracle', 4),
      item('cpu', 1),
      item('memoria', 1),
      item('disco', 1),
      item('carga', 1),
      item('nucleos', 4),
      item('saude', 2),
      item('servicos', 2),
    ],
  },
  {
    id: 'balanced',
    name: 'Moderno Equilibrado',
    description: 'Layout padrão com métricas, projetos, alertas, bancos e radar.',
    surfaceStyle: 'cards',
    widgets: DEFAULT_WIDGETS,
  },
  {
    id: 'minimal',
    name: 'Minimalista Editorial',
    description: 'Visual limpo sem molduras com foco em recursos e projetos.',
    surfaceStyle: 'minimal',
    widgets: [
      item('cpu', 1),
      item('memoria', 1),
      item('disco', 1),
      item('carga', 1),
      item('saude', 2),
      item('servicos', 2),
      item('projetos', 2),
      item('atalhos', 2),
    ],
  },
  {
    id: 'noc',
    name: 'NOC / Observabilidade',
    description: 'Grid compacto com gráfico de CPU, logs, túnel, radar e auditoria.',
    surfaceStyle: 'compact',
    widgets: [
      item('cpu', 1),
      item('memoria', 1),
      item('disco', 1),
      item('carga', 1),
      item('grafico', 4),
      item('nucleos', 4),
      item('alertas', 2),
      item('logs', 2),
      item('tunel', 2),
      item('rotas', 2),
      item('radar', 2),
      item('auditoria', 2),
    ],
  },
  {
    id: 'apps',
    name: 'Apps & Minecraft',
    description: 'Focado em projetos K3s, servidor Minecraft, bancos, Docker e S3.',
    surfaceStyle: 'cards',
    widgets: [
      item('projetos', 2),
      item('mine', 2),
      item('bancos', 2),
      item('docker', 2),
      item('garage', 2),
      item('buckets', 2),
      item('git', 2),
      item('oracle', 2),
      item('atalhos', 4),
    ],
  },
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
