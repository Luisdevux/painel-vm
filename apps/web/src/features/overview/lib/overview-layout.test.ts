import { describe, expect, it } from 'vitest';
import {
  cycleWidgetSize,
  DEFAULT_WIDGETS,
  moveWidget,
  OVERVIEW_PRESETS,
  parseStoredLayout,
  resolveWidgets,
  toggleWidget,
} from './overview-layout';
import { findWidget } from './widget-catalog';

describe('overview-layout', () => {
  it('usa padrão quando layout está vazio e ignora widgets desconhecidos', () => {
    expect(resolveWidgets(undefined)).toEqual(DEFAULT_WIDGETS);
    expect(resolveWidgets({ widgets: null })).toEqual(DEFAULT_WIDGETS);
    expect(
      resolveWidgets({ widgets: [{ id: 'cpu', size: 4 }, { id: 'inexistente', size: 1 }] }),
    ).toEqual([{ id: 'cpu', size: 1 }]);
  });

  it('move, alterna presença e cicla tamanho', () => {
    const moved = moveWidget(DEFAULT_WIDGETS, 'disco', 0);
    expect(moved[0]?.id).toBe('disco');

    const added = toggleWidget(DEFAULT_WIDGETS, 'oracle');
    expect(added.some((w) => w.id === 'oracle')).toBe(true);
    const removed = toggleWidget(added, 'oracle');
    expect(removed.some((w) => w.id === 'oracle')).toBe(false);

    const cycled = cycleWidgetSize([{ id: 'cpu', size: 1 }], 'cpu');
    expect(cycled[0]?.size).toBe(2);
    expect(cycleWidgetSize(cycled, 'cpu')[0]?.size).toBe(1);
  });

  it('valida JSON salvo localmente', () => {
    expect(parseStoredLayout('{"widgets":[{"id":"cpu","size":1}]}')?.widgets).toHaveLength(1);
    expect(parseStoredLayout('invalido')).toBeNull();
  });

  it('garante que todos os presets usam apenas widgets e tamanhos válidos do catálogo', () => {
    expect(OVERVIEW_PRESETS.length).toBeGreaterThanOrEqual(5);
    for (const preset of OVERVIEW_PRESETS) {
      expect(preset.widgets.length).toBeGreaterThan(0);
      for (const w of preset.widgets) {
        const info = findWidget(w.id);
        expect(info, `widget "${w.id}" ausente no catálogo`).toBeDefined();
        expect(info!.sizes, `tamanho ${w.size} inválido para "${w.id}"`).toContain(w.size);
      }
    }
  });
});
