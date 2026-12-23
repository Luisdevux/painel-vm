import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_STORAGE_KEY,
  applyAppearanceToDom,
  DEFAULT_APPEARANCE,
  LEGACY_THEME_STORAGE_KEY,
  readStoredAppearance,
  writeStoredAppearance,
} from './appearance';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function createFakeDocument() {
  const classes = new Set<string>();
  const metaAttrs = new Map<string, string>();
  const dataset: Record<string, string | undefined> = {};
  const meta = {
    getAttribute: (name: string) => metaAttrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      metaAttrs.set(name, value);
    },
  };
  return {
    documentElement: {
      dataset,
      classList: {
        toggle: (name: string, force?: boolean) => {
          const shouldAdd = force ?? !classes.has(name);
          if (shouldAdd) classes.add(name);
          else classes.delete(name);
          return shouldAdd;
        },
        contains: (name: string) => classes.has(name),
      },
    },
    querySelector: (selector: string) => (selector === 'meta[name="theme-color"]' ? meta : null),
    _meta: meta,
  };
}

describe('appearance', () => {
  let fakeDoc: ReturnType<typeof createFakeDocument>;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    fakeDoc = createFakeDocument();
    vi.stubGlobal('document', fakeDoc);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('usa padrão quando storage está vazio ou inválido', () => {
    expect(readStoredAppearance()).toEqual(DEFAULT_APPEARANCE);
    localStorage.setItem(APPEARANCE_STORAGE_KEY, '{"palette":"invalida"}');
    expect(readStoredAppearance()).toEqual(DEFAULT_APPEARANCE);
    localStorage.setItem(APPEARANCE_STORAGE_KEY, '{quebrado');
    expect(readStoredAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  it('migra vmcontrol-theme legado quando nova chave não existe', () => {
    localStorage.setItem(LEGACY_THEME_STORAGE_KEY, 'light');
    expect(readStoredAppearance()).toEqual({ ...DEFAULT_APPEARANCE, mode: 'light' });
  });

  it('persiste aparência e espelha vmcontrol-theme legado', () => {
    const custom = {
      mode: 'light' as const,
      palette: 'nord' as const,
      surfaceStyle: 'classic' as const,
      radius: 'rounded' as const,
    };
    writeStoredAppearance(custom);
    expect(readStoredAppearance()).toEqual(custom);
    expect(localStorage.getItem(LEGACY_THEME_STORAGE_KEY)).toBe('light');
  });

  it('aplica classes, data attributes e theme-color no DOM', () => {
    applyAppearanceToDom({
      mode: 'dark',
      palette: 'emerald',
      surfaceStyle: 'glass',
      radius: 'sharp',
    });
    expect(fakeDoc.documentElement.classList.contains('dark')).toBe(true);
    expect(fakeDoc.documentElement.dataset.palette).toBe('emerald');
    expect(fakeDoc.documentElement.dataset.radius).toBe('sharp');
    expect(fakeDoc.documentElement.dataset.overviewStyle).toBe('glass');
    expect(fakeDoc._meta.getAttribute('content')).toBe('#07100c');

    applyAppearanceToDom({
      mode: 'light',
      palette: 'nord',
      surfaceStyle: 'minimal',
      radius: 'rounded',
    });
    expect(fakeDoc.documentElement.classList.contains('dark')).toBe(false);
    expect(fakeDoc.documentElement.dataset.palette).toBe('nord');
    expect(fakeDoc._meta.getAttribute('content')).toBe('#eceff4');

    applyAppearanceToDom({
      mode: 'dark',
      palette: 'original',
      surfaceStyle: 'original',
      radius: 'default',
    });
    expect(fakeDoc.documentElement.classList.contains('dark')).toBe(true);
    expect(fakeDoc.documentElement.dataset.palette).toBe('original');
    expect(fakeDoc.documentElement.dataset.overviewStyle).toBe('original');
    expect(fakeDoc._meta.getAttribute('content')).toBe('#09090b');
  });
});
