import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_STORAGE_KEY,
  applyAppearanceToDom,
  DEFAULT_APPEARANCE,
  exportAppearanceJson,
  LEGACY_THEME_STORAGE_KEY,
  mixHex,
  parseAppearanceJson,
  pickContrastingForeground,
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
  const styleProps = new Map<string, string>();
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
      style: {
        setProperty: (k: string, v: string) => styleProps.set(k, v),
        getPropertyValue: (k: string) => styleProps.get(k) ?? '',
        removeProperty: (k: string) => styleProps.delete(k),
      },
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
    _styleProps: styleProps,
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

  it('usa padrão quando storage está vazio ou inválido e preenche defaults em JSON legado', () => {
    expect(readStoredAppearance()).toEqual(DEFAULT_APPEARANCE);
    localStorage.setItem(APPEARANCE_STORAGE_KEY, '{"palette":"invalida"}');
    expect(readStoredAppearance()).toEqual(DEFAULT_APPEARANCE);
    localStorage.setItem(APPEARANCE_STORAGE_KEY, '{quebrado');
    expect(readStoredAppearance()).toEqual(DEFAULT_APPEARANCE);

    localStorage.setItem(
      APPEARANCE_STORAGE_KEY,
      '{"mode":"dark","palette":"nord","surfaceStyle":"classic","radius":"rounded"}',
    );
    expect(readStoredAppearance()).toEqual({
      ...DEFAULT_APPEARANCE,
      palette: 'nord',
      surfaceStyle: 'classic',
      radius: 'rounded',
    });
  });

  it('migra vmcontrol-theme legado quando nova chave não existe', () => {
    localStorage.setItem(LEGACY_THEME_STORAGE_KEY, 'light');
    expect(readStoredAppearance()).toEqual({ ...DEFAULT_APPEARANCE, mode: 'light' });
  });

  it('persiste aparência e espelha vmcontrol-theme legado', () => {
    const custom = {
      ...DEFAULT_APPEARANCE,
      mode: 'light' as const,
      palette: 'nord' as const,
      surfaceStyle: 'classic' as const,
      radius: 'rounded' as const,
      contentWidth: 'wide' as const,
    };
    writeStoredAppearance(custom);
    expect(readStoredAppearance()).toEqual(custom);
    expect(localStorage.getItem(LEGACY_THEME_STORAGE_KEY)).toBe('light');
  });

  it('calcula contraste WCAG e mistura cores hex corretamente', () => {
    expect(pickContrastingForeground('#ffffff')).toBe('#09090b');
    expect(pickContrastingForeground('#000000')).toBe('#ffffff');
    expect(pickContrastingForeground('#38bdf8')).toBe('#09090b');
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it('aplica CSS vars inline no tema custom e limpa ao voltar para paleta pronta', () => {
    applyAppearanceToDom({
      ...DEFAULT_APPEARANCE,
      palette: 'custom',
      customTheme: {
        background: '#101014',
        card: '#181820',
        foreground: '#f5f5f5',
        mutedForeground: '#a1a1aa',
        primary: '#22c55e',
        accent: '#1f2937',
        border: '#27272a',
        radiusPx: 14,
      },
    });
    expect(fakeDoc.documentElement.dataset.palette).toBe('custom');
    expect(fakeDoc._styleProps.get('--background')).toBe('#101014');
    expect(fakeDoc._styleProps.get('--primary')).toBe('#22c55e');
    expect(fakeDoc._styleProps.get('--radius')).toBe('14px');
    expect(fakeDoc._meta.getAttribute('content')).toBe('#101014');

    applyAppearanceToDom({
      ...DEFAULT_APPEARANCE,
      mode: 'dark',
      palette: 'original',
      surfaceStyle: 'original',
      radius: 'default',
    });
    expect(fakeDoc.documentElement.dataset.palette).toBe('original');
    expect(fakeDoc._styleProps.size).toBe(0);
    expect(fakeDoc._meta.getAttribute('content')).toBe('#09090b');
  });

  it('exporta e importa JSON validado de aparência', () => {
    const exported = exportAppearanceJson({
      ...DEFAULT_APPEARANCE,
      palette: 'custom',
      fontFamily: 'mono',
      customTheme: {
        background: '#050505',
        card: '#111111',
        foreground: '#ffffff',
        mutedForeground: '#999999',
        primary: '#f59e0b',
        accent: '#222222',
        border: '#333333',
        radiusPx: 6,
      },
    });
    expect(parseAppearanceJson(exported)?.fontFamily).toBe('mono');
    expect(parseAppearanceJson('{"palette":"custom","customTheme":{"background":"nope"}}')).toBeNull();
  });
});
