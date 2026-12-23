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

export const UserAppearanceSchema = z.object({
  mode: ThemeModeSchema,
  palette: ColorPaletteSchema,
  surfaceStyle: OverviewSurfaceStyleSchema,
  radius: BorderRadiusSchema,
});

export const UserAppearanceResponseSchema = z.object({
  appearance: UserAppearanceSchema.nullable(),
});

export type ThemeMode = z.infer<typeof ThemeModeSchema>;
export type ColorPalette = z.infer<typeof ColorPaletteSchema>;
export type OverviewSurfaceStyle = z.infer<typeof OverviewSurfaceStyleSchema>;
export type BorderRadius = z.infer<typeof BorderRadiusSchema>;
export type UserAppearance = z.infer<typeof UserAppearanceSchema>;
export type UserAppearanceResponse = z.infer<typeof UserAppearanceResponseSchema>;
