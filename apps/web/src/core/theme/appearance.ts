import {
  UserAppearanceSchema,
  type BarStyle,
  type BorderRadius,
  type ColorPalette,
  type ContentWidth,
  type CustomThemeTokens,
  type FontFamily,
  type OverviewSurfaceStyle,
  type SidebarStyle,
  type ThemeMode,
  type UiDensity,
  type UserAppearance,
} from '@vmcontrol/shared';

export const APPEARANCE_STORAGE_KEY = 'vmcontrol-appearance-v1';
export const LEGACY_THEME_STORAGE_KEY = 'vmcontrol-theme';

export const DEFAULT_APPEARANCE: UserAppearance = {
  mode: 'dark',
  palette: 'charcoal',
  surfaceStyle: 'cards',
  radius: 'default',
  contentWidth: 'standard',
  density: 'comfortable',
  fontFamily: 'inter',
  sidebarStyle: 'default',
  barStyle: 'auto',
};

export const DEFAULT_CUSTOM_THEME_DARK: CustomThemeTokens = {
  background: '#0c0c0f',
  card: '#111116',
  foreground: '#f4f4f6',
  mutedForeground: '#a0a0ab',
  primary: '#38bdf8',
  accent: '#1e293b',
  border: '#22222a',
  radiusPx: 10,
};

export const DEFAULT_CUSTOM_THEME_LIGHT: CustomThemeTokens = {
  background: '#f8fafc',
  card: '#ffffff',
  foreground: '#0f172a',
  mutedForeground: '#475569',
  primary: '#1d4ed8',
  accent: '#e2e8f0',
  border: '#cbd5e1',
  radiusPx: 10,
};

const PALETTE_BASE_TOKENS: Record<
  Exclude<ColorPalette, 'custom'>,
  { dark: CustomThemeTokens; light: CustomThemeTokens }
> = {
  charcoal: {
    dark: {
      background: '#0c0c0f',
      card: '#111116',
      foreground: '#f4f4f6',
      mutedForeground: '#a0a0ab',
      primary: '#f4f4f6',
      accent: '#222229',
      border: '#22222a',
      radiusPx: 10,
    },
    light: {
      background: '#fcfcfc',
      card: '#ffffff',
      foreground: '#18181b',
      mutedForeground: '#71717a',
      primary: '#18181b',
      accent: '#f4f4f5',
      border: '#e4e4e7',
      radiusPx: 10,
    },
  },
  original: {
    dark: {
      background: '#09090b',
      card: '#111114',
      foreground: '#fafafa',
      mutedForeground: '#9f9fa9',
      primary: '#fafafa',
      accent: '#27272a',
      border: '#27272a',
      radiusPx: 10,
    },
    light: {
      background: '#fcfcfc',
      card: '#ffffff',
      foreground: '#09090b',
      mutedForeground: '#71717a',
      primary: '#18181b',
      accent: '#f4f4f5',
      border: '#e4e4e7',
      radiusPx: 10,
    },
  },
  midnight: {
    dark: {
      background: '#080d18',
      card: '#0f172a',
      foreground: '#edf3ff',
      mutedForeground: '#96a8c7',
      primary: '#38bdf8',
      accent: '#1c2c4d',
      border: '#1e2d4b',
      radiusPx: 10,
    },
    light: {
      background: '#f5f8ff',
      card: '#ffffff',
      foreground: '#0c172b',
      mutedForeground: '#4c5d7a',
      primary: '#1d4ed8',
      accent: '#e4ecfc',
      border: '#d5e0f4',
      radiusPx: 10,
    },
  },
  emerald: {
    dark: {
      background: '#07100c',
      card: '#0d1914',
      foreground: '#ebf8f1',
      mutedForeground: '#91b3a3',
      primary: '#34d399',
      accent: '#193127',
      border: '#1c3329',
      radiusPx: 10,
    },
    light: {
      background: '#f4fbf7',
      card: '#ffffff',
      foreground: '#0b1d15',
      mutedForeground: '#446555',
      primary: '#047857',
      accent: '#dff2e8',
      border: '#cde4d7',
      radiusPx: 10,
    },
  },
  amber: {
    dark: {
      background: '#100d09',
      card: '#18130d',
      foreground: '#fbf4ea',
      mutedForeground: '#b8a58e',
      primary: '#f59e0b',
      accent: '#31261a',
      border: '#32271b',
      radiusPx: 10,
    },
    light: {
      background: '#fffbf5',
      card: '#ffffff',
      foreground: '#22170a',
      mutedForeground: '#6e5940',
      primary: '#b45309',
      accent: '#f6e7d0',
      border: '#ebd9bd',
      radiusPx: 10,
    },
  },
  violet: {
    dark: {
      background: '#0b0914',
      card: '#131020',
      foreground: '#f4f1ff',
      mutedForeground: '#a59bc4',
      primary: '#a78bfa',
      accent: '#292244',
      border: '#2a2244',
      radiusPx: 10,
    },
    light: {
      background: '#f8f6ff',
      card: '#ffffff',
      foreground: '#17122b',
      mutedForeground: '#5e5480',
      primary: '#6d28d9',
      accent: '#e8e1fb',
      border: '#dcd2f6',
      radiusPx: 10,
    },
  },
  rose: {
    dark: {
      background: '#110a0d',
      card: '#191015',
      foreground: '#fdf2f5',
      mutedForeground: '#be9ba6',
      primary: '#fb7185',
      accent: '#36202a',
      border: '#36212b',
      radiusPx: 10,
    },
    light: {
      background: '#fff6f8',
      card: '#ffffff',
      foreground: '#241016',
      mutedForeground: '#74515b',
      primary: '#be123c',
      accent: '#f9e1e8',
      border: '#efd1d9',
      radiusPx: 10,
    },
  },
  nord: {
    dark: {
      background: '#242933',
      card: '#2e3440',
      foreground: '#eceff4',
      mutedForeground: '#b2bac9',
      primary: '#88c0d0',
      accent: '#434c5e',
      border: '#3b4252',
      radiusPx: 10,
    },
    light: {
      background: '#eceff4',
      card: '#f8fafc',
      foreground: '#2e3440',
      mutedForeground: '#4c566a',
      primary: '#4c6b94',
      accent: '#d8dee9',
      border: '#d0d7e3',
      radiusPx: 10,
    },
  },
};

export function getPaletteBaseTokens(
  palette: ColorPalette,
  mode: ThemeMode,
): CustomThemeTokens {
  if (palette === 'custom') {
    return mode === 'dark'
      ? { ...DEFAULT_CUSTOM_THEME_DARK }
      : { ...DEFAULT_CUSTOM_THEME_LIGHT };
  }
  return { ...PALETTE_BASE_TOKENS[palette][mode] };
}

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
  {
    id: 'custom',
    label: 'Personalizado',
    description: 'Estilize cores, bordas, fonte e layout livremente',
    darkSwatches: ['#0c0c0f', '#111116', '#38bdf8'],
    lightSwatches: ['#f8fafc', '#ffffff', '#1d4ed8'],
    darkThemeColor: '#0c0c0f',
    lightThemeColor: '#f8fafc',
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

export const CONTENT_WIDTH_OPTIONS: ReadonlyArray<{ id: ContentWidth; label: string }> = [
  { id: 'standard', label: 'Padrão (1280px)' },
  { id: 'wide', label: 'Ampla (1600px)' },
  { id: 'full', label: 'Tela inteira' },
];

export const DENSITY_OPTIONS: ReadonlyArray<{ id: UiDensity; label: string }> = [
  { id: 'compact', label: 'Compacta' },
  { id: 'comfortable', label: 'Confortável' },
  { id: 'spacious', label: 'Espaçosa' },
];

export const FONT_FAMILY_OPTIONS: ReadonlyArray<{ id: FontFamily; label: string }> = [
  { id: 'inter', label: 'Inter (Padrão)' },
  { id: 'system', label: 'Sistema' },
  { id: 'mono', label: 'Mono (Técnico)' },
];

export const SIDEBAR_STYLE_OPTIONS: ReadonlyArray<{ id: SidebarStyle; label: string }> = [
  { id: 'default', label: 'Translúcida' },
  { id: 'solid', label: 'Sólida' },
  { id: 'transparent', label: 'Integrada' },
];

export const BAR_STYLE_OPTIONS: ReadonlyArray<{ id: BarStyle; label: string }> = [
  { id: 'auto', label: 'Automática' },
  { id: 'emerald', label: 'Verde clássico' },
  { id: 'primary', label: 'Cor primária' },
  { id: 'neutral', label: 'Neutra' },
];

const CUSTOM_CSS_VARS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--border',
  '--input',
  '--ring',
  '--radius',
] as const;

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  const w = Math.max(0, Math.min(1, weightB));
  return toHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

/** Calcula luminância relativa sRGB (WCAG 2.1) e escolhe texto escuro ou claro de maior contraste. */
export function pickContrastingForeground(hex: string): '#09090b' | '#ffffff' {
  const [r, g, b] = parseHexRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return luminance > 0.18 ? '#09090b' : '#ffffff';
}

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
  root.dataset.density = appearance.density;
  root.dataset.font = appearance.fontFamily;
  root.dataset.sidebarStyle = appearance.sidebarStyle;
  root.dataset.barStyle = appearance.barStyle;

  const metaTheme = document.querySelector('meta[name="theme-color"]');

  if (appearance.palette === 'custom') {
    const tokens =
      appearance.customTheme ??
      (appearance.mode === 'dark' ? DEFAULT_CUSTOM_THEME_DARK : DEFAULT_CUSTOM_THEME_LIGHT);
    const popover = mixHex(tokens.card, tokens.foreground, 0.04);
    const secondary = mixHex(tokens.card, tokens.accent, 0.6);
    const muted = mixHex(tokens.background, tokens.card, 0.75);
    const input = mixHex(tokens.border, tokens.foreground, 0.1);
    const primaryFg = pickContrastingForeground(tokens.primary);
    const accentFg = pickContrastingForeground(tokens.accent);
    const secondaryFg = pickContrastingForeground(secondary);

    root.style.setProperty('--background', tokens.background);
    root.style.setProperty('--foreground', tokens.foreground);
    root.style.setProperty('--card', tokens.card);
    root.style.setProperty('--card-foreground', tokens.foreground);
    root.style.setProperty('--popover', popover);
    root.style.setProperty('--popover-foreground', tokens.foreground);
    root.style.setProperty('--primary', tokens.primary);
    root.style.setProperty('--primary-foreground', primaryFg);
    root.style.setProperty('--secondary', secondary);
    root.style.setProperty('--secondary-foreground', secondaryFg);
    root.style.setProperty('--muted', muted);
    root.style.setProperty('--muted-foreground', tokens.mutedForeground);
    root.style.setProperty('--accent', tokens.accent);
    root.style.setProperty('--accent-foreground', accentFg);
    root.style.setProperty('--border', tokens.border);
    root.style.setProperty('--input', input);
    root.style.setProperty('--ring', tokens.primary);
    root.style.setProperty('--radius', `${tokens.radiusPx}px`);

    if (metaTheme) {
      metaTheme.setAttribute('content', tokens.background);
    }
    return;
  }

  for (const cssVar of CUSTOM_CSS_VARS) {
    root.style.removeProperty(cssVar);
  }
  const palette = findPaletteOption(appearance.palette);
  if (metaTheme) {
    metaTheme.setAttribute(
      'content',
      appearance.mode === 'dark' ? palette.darkThemeColor : palette.lightThemeColor,
    );
  }
}

function sameCustomTheme(
  a: CustomThemeTokens | undefined,
  b: CustomThemeTokens | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.background === b.background &&
    a.card === b.card &&
    a.foreground === b.foreground &&
    a.mutedForeground === b.mutedForeground &&
    a.primary === b.primary &&
    a.accent === b.accent &&
    a.border === b.border &&
    a.radiusPx === b.radiusPx
  );
}

export function sameAppearance(a: UserAppearance, b: UserAppearance): boolean {
  return (
    a.mode === b.mode &&
    a.palette === b.palette &&
    a.surfaceStyle === b.surfaceStyle &&
    a.radius === b.radius &&
    a.contentWidth === b.contentWidth &&
    a.density === b.density &&
    a.fontFamily === b.fontFamily &&
    a.sidebarStyle === b.sidebarStyle &&
    a.barStyle === b.barStyle &&
    sameCustomTheme(a.customTheme, b.customTheme)
  );
}

export function exportAppearanceJson(appearance: UserAppearance): string {
  return JSON.stringify(appearance, null, 2);
}

export function parseAppearanceJson(raw: string): UserAppearance | null {
  try {
    const parsed = UserAppearanceSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
