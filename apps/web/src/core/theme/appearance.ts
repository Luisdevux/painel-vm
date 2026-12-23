import {
  UserAppearanceSchema,
  type BorderRadius,
  type ColorPalette,
  type OverviewSurfaceStyle,
  type UserAppearance,
} from '@vmcontrol/shared';

export const APPEARANCE_STORAGE_KEY = 'vmcontrol-appearance-v1';
export const LEGACY_THEME_STORAGE_KEY = 'vmcontrol-theme';

export const DEFAULT_APPEARANCE: UserAppearance = {
  mode: 'dark',
  palette: 'charcoal',
  surfaceStyle: 'cards',
  radius: 'default',
};

export interface PaletteOption {
  id: ColorPalette;
  label: string;
  description: string;
  darkSwatches: readonly [string, string, string];
  lightSwatches: readonly [string, string, string];
  darkThemeColor: string;
  lightThemeColor: string;
}

export const PALETTE_OPTIONS: ReadonlyArray<PaletteOption> = [
  {
    id: 'charcoal',
    label: 'Charcoal',
    description: 'Grafite neutro de alto contraste',
    darkSwatches: ['#0c0c0f', '#111116', '#f4f4f6'],
    lightSwatches: ['#fafafa', '#ffffff', '#18181b'],
    darkThemeColor: '#0c0c0f',
    lightThemeColor: '#ffffff',
  },
  {
    id: 'original',
    label: 'Original (Zinc)',
    description: 'Esquema original do painel com cards elevados e bordas marcadas',
    darkSwatches: ['#09090b', '#141418', '#fafafa'],
    lightSwatches: ['#fcfcfc', '#ffffff', '#18181b'],
    darkThemeColor: '#09090b',
    lightThemeColor: '#ffffff',
  },
  {
    id: 'midnight',
    label: 'Midnight Blue',
    description: 'Ardósia azulada com destaque ciano',
    darkSwatches: ['#080d18', '#0f172a', '#38bdf8'],
    lightSwatches: ['#f5f8ff', '#ffffff', '#1d4ed8'],
    darkThemeColor: '#080d18',
    lightThemeColor: '#f5f8ff',
  },
  {
    id: 'emerald',
    label: 'Terminal Esmeralda',
    description: 'Inspirado em consoles Linux',
    darkSwatches: ['#07100c', '#0d1914', '#34d399'],
    lightSwatches: ['#f4fbf7', '#ffffff', '#047857'],
    darkThemeColor: '#07100c',
    lightThemeColor: '#f4fbf7',
  },
  {
    id: 'amber',
    label: 'Âmbar Ops',
    description: 'Grafite quente com realce âmbar',
    darkSwatches: ['#100d09', '#18130d', '#f59e0b'],
    lightSwatches: ['#fffbf5', '#ffffff', '#b45309'],
    darkThemeColor: '#100d09',
    lightThemeColor: '#fffbf5',
  },
  {
    id: 'violet',
    label: 'Violeta Pro',
    description: 'Índigo profundo e acento violeta',
    darkSwatches: ['#0b0914', '#131020', '#a78bfa'],
    lightSwatches: ['#f8f6ff', '#ffffff', '#6d28d9'],
    darkThemeColor: '#0b0914',
    lightThemeColor: '#f8f6ff',
  },
  {
    id: 'rose',
    label: 'Carmesim',
    description: 'Carvão vinho com toque rosa',
    darkSwatches: ['#110a0d', '#191015', '#fb7185'],
    lightSwatches: ['#fff6f8', '#ffffff', '#be123c'],
    darkThemeColor: '#110a0d',
    lightThemeColor: '#fff6f8',
  },
  {
    id: 'nord',
    label: 'Nord Frost',
    description: 'Paleta Nord suave e equilibrada',
    darkSwatches: ['#242933', '#2e3440', '#88c0d0'],
    lightSwatches: ['#eceff4', '#f8fafc', '#4c6b94'],
    darkThemeColor: '#242933',
    lightThemeColor: '#eceff4',
  },
];

export interface SurfaceStyleOption {
  id: OverviewSurfaceStyle;
  label: string;
  description: string;
}

export const SURFACE_STYLE_OPTIONS: ReadonlyArray<SurfaceStyleOption> = [
  {
    id: 'cards',
    label: 'Cards Modernos',
    description: 'Bordas limpas e espaçamento equilibrado',
  },
  {
    id: 'original',
    label: 'Original (Clássico Exato)',
    description: 'Layout original completo: saúde rápida, cards com ícones, RX/TX e barrinhas verdes',
  },
  {
    id: 'classic',
    label: 'Clássico VM Control',
    description: 'Títulos em caixa alta, barras grossas e sombra leve',
  },
  {
    id: 'minimal',
    label: 'Minimalista Editorial',
    description: 'Sem molduras, tipografia maior e linhas finas',
  },
  {
    id: 'glass',
    label: 'Vidro Translúcido',
    description: 'Superfície translúcida com detalhe superior',
  },
  {
    id: 'compact',
    label: 'Compacto NOC',
    description: 'Grid mais denso para monitoramento contínuo',
  },
];

export interface RadiusOption {
  id: BorderRadius;
  label: string;
  previewClass: string;
}

export const RADIUS_OPTIONS: ReadonlyArray<RadiusOption> = [
  { id: 'sharp', label: 'Reto', previewClass: 'rounded-sm' },
  { id: 'default', label: 'Padrão', previewClass: 'rounded-md' },
  { id: 'rounded', label: 'Arredondado', previewClass: 'rounded-xl' },
];

export function findPaletteOption(id: ColorPalette): PaletteOption {
  return PALETTE_OPTIONS.find((p) => p.id === id) ?? PALETTE_OPTIONS[0]!;
}

export function readStoredAppearance(): UserAppearance {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = UserAppearanceSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    }
    const legacy = localStorage.getItem(LEGACY_THEME_STORAGE_KEY);
    if (legacy === 'light' || legacy === 'dark') {
      return { ...DEFAULT_APPEARANCE, mode: legacy };
    }
    return DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function writeStoredAppearance(appearance: UserAppearance): void {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
    localStorage.setItem(LEGACY_THEME_STORAGE_KEY, appearance.mode);
  } catch {
    // Safari private mode / storage bloqueado
  }
}

export function applyAppearanceToDom(appearance: UserAppearance): void {
  const root = document.documentElement;
  root.classList.toggle('dark', appearance.mode === 'dark');
  root.dataset.palette = appearance.palette;
  root.dataset.radius = appearance.radius;
  root.dataset.overviewStyle = appearance.surfaceStyle;
  const palette = findPaletteOption(appearance.palette);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute(
      'content',
      appearance.mode === 'dark' ? palette.darkThemeColor : palette.lightThemeColor,
    );
  }
}

export function sameAppearance(a: UserAppearance, b: UserAppearance): boolean {
  return (
    a.mode === b.mode &&
    a.palette === b.palette &&
    a.surfaceStyle === b.surfaceStyle &&
    a.radius === b.radius
  );
}
