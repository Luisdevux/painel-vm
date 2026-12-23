import { describe, expect, it } from 'vitest';
import { DEFAULT_HIDDEN, filterNavSections, NAV_ITEMS, NAV_SECTIONS } from './navigation';

describe('navigation', () => {
  it('não esconde nenhuma tela por padrão no VM Control', () => {
    expect(DEFAULT_HIDDEN).toEqual([]);
    const visible = filterNavSections(NAV_SECTIONS, DEFAULT_HIDDEN);
    expect(visible.length).toBe(NAV_SECTIONS.length);
  });

  it('remove seção inteira e itens individuais quando ocultos', () => {
    const visible = filterNavSections(NAV_SECTIONS, ['docker', '/minecraft']);
    expect(visible.find((s) => s.id === 'docker')).toBeUndefined();
    const apps = visible.find((s) => s.id === 'apps');
    expect(apps?.items.some((i) => i.path === '/minecraft')).toBe(false);
    expect(apps?.items.some((i) => i.path === '/projects')).toBe(true);
  });

  it('inclui descrição em todos os itens e rotas únicas', () => {
    const paths = NAV_ITEMS.map((i) => i.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const item of NAV_ITEMS) {
      expect(item.description.trim().length).toBeGreaterThan(5);
    }
  });
});
