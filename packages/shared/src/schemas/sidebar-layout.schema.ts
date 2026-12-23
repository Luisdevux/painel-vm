import { z } from 'zod';

export const SidebarLayoutSchema = z.object({
  hidden: z.array(z.string().regex(/^[a-z0-9/?=-]{1,60}$/, 'Item inválido.')).max(80).nullable(),
});

export type SidebarLayout = z.infer<typeof SidebarLayoutSchema>;
