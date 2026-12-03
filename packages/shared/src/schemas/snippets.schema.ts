import { z } from 'zod';

export const SnippetCategorySchema = z.enum(['host', 'rcon', 'k8s', 'docker']);

export const CommandSnippetSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  category: SnippetCategorySchema,
  command: z.string().min(1).max(500),
  description: z.string().max(240).optional(),
  requiresSudo: z.boolean().default(false),
  createdAt: z.string().datetime(),
});

export const CreateSnippetBodySchema = z.object({
  name: z.string().trim().min(1, 'Nome obrigatório').max(80),
  category: SnippetCategorySchema,
  command: z.string().trim().min(1, 'Comando obrigatório').max(500),
  description: z.string().trim().max(240).optional(),
  requiresSudo: z.boolean().default(false),
});

export const UpdateSnippetBodySchema = CreateSnippetBodySchema;

export type SnippetCategory = z.infer<typeof SnippetCategorySchema>;
export type CommandSnippet = z.infer<typeof CommandSnippetSchema>;
export type CreateSnippetBody = z.infer<typeof CreateSnippetBodySchema>;
export type UpdateSnippetBody = z.infer<typeof UpdateSnippetBodySchema>;
