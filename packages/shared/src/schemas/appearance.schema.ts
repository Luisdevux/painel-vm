import { z } from 'zod';

export const ThemeModeSchema = z.enum(['dark', 'light']);
export const ColorPaletteSchema = z.enum([
  'charcoal',
  'original',
  'midnight',
  'emerald',
  'amber',
  'violet',
  'rose',
  'nord',
  'custom',
]);
export const OverviewSurfaceStyleSchema = z.enum([
  'cards',
  'original',
  'classic',
  'minimal',
  'glass',
  'compact',
]);
export const BorderRadiusSchema = z.enum(['sharp', 'default', 'rounded']);
export const ContentWidthSchema = z.enum(['standard', 'wide', 'full']);
export const UiDensitySchema = z.enum(['compact', 'comfortable', 'spacious']);
export const FontFamilySchema = z.enum(['inter', 'system', 'mono']);
export const SidebarStyleSchema = z.enum(['default', 'solid', 'transparent']);
export const BarStyleSchema = z.enum(['auto', 'emerald', 'primary', 'neutral']);
export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor hex inválida');

export const CustomThemeTokensSchema = z.object({
  background: HexColorSchema,
  card: HexColorSchema,
  foreground: HexColorSchema,
  mutedForeground: HexColorSchema,
  primary: HexColorSchema,
  accent: HexColorSchema,
  border: HexColorSchema,
  radiusPx: z.number().int().min(0).max(24).default(10),
});

export const UserAppearanceSchema = z.object({
  mode: ThemeModeSchema,
  palette: ColorPaletteSchema,
  surfaceStyle: OverviewSurfaceStyleSchema,
  radius: BorderRadiusSchema,
  contentWidth: ContentWidthSchema.default('standard'),
  density: UiDensitySchema.default('comfortable'),
  fontFamily: FontFamilySchema.default('inter'),
  sidebarStyle: SidebarStyleSchema.default('default'),
  barStyle: BarStyleSchema.default('auto'),
  customTheme: CustomThemeTokensSchema.optional(),
});

export const UserAppearanceResponseSchema = z.object({
  appearance: UserAppearanceSchema.nullable(),
});

export type ThemeMode = z.infer<typeof ThemeModeSchema>;
export type ColorPalette = z.infer<typeof ColorPaletteSchema>;
export type OverviewSurfaceStyle = z.infer<typeof OverviewSurfaceStyleSchema>;
export type BorderRadius = z.infer<typeof BorderRadiusSchema>;
export type ContentWidth = z.infer<typeof ContentWidthSchema>;
export type UiDensity = z.infer<typeof UiDensitySchema>;
export type FontFamily = z.infer<typeof FontFamilySchema>;
export type SidebarStyle = z.infer<typeof SidebarStyleSchema>;
export type BarStyle = z.infer<typeof BarStyleSchema>;
export type CustomThemeTokens = z.infer<typeof CustomThemeTokensSchema>;
export type UserAppearance = z.infer<typeof UserAppearanceSchema>;
export type UserAppearanceResponse = z.infer<typeof UserAppearanceResponseSchema>;
