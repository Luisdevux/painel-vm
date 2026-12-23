import { z } from 'zod';

export const OverviewWidgetSizeSchema = z.union([z.literal(1), z.literal(2), z.literal(4)]);

export const OverviewWidgetSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'Widget inválido.'),
  size: OverviewWidgetSizeSchema,
});

export const OverviewLayoutSchema = z.object({
  widgets: z
    .array(OverviewWidgetSchema)
    .max(80)
    .refine((list) => new Set(list.map((w) => w.id)).size === list.length, 'Widget repetido.')
    .nullable(),
});

export type OverviewWidgetSize = z.infer<typeof OverviewWidgetSizeSchema>;
export type OverviewWidget = z.infer<typeof OverviewWidgetSchema>;
export type OverviewLayout = z.infer<typeof OverviewLayoutSchema>;
