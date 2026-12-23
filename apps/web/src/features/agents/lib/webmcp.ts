/**
 * WebMCP: expõe ferramentas read-only para agentes no navegador.
 * Falhas aqui nunca devem impactar o funcionamento do painel.
 */
export interface AgentTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; untrustedContentHint?: boolean };
  execute: (input: Record<string, unknown>) => Promise<unknown>;
}

interface ModelContext {
  registerTool: (tool: AgentTool, options?: { signal?: AbortSignal }) => Promise<void> | void;
}

export function getModelContext(): ModelContext | null {
  const context = (document as Document & { modelContext?: Partial<ModelContext> }).modelContext;
  return typeof context?.registerTool === 'function' ? (context as ModelContext) : null;
}

async function explainErrors(tool: AgentTool, input: Record<string, unknown>): Promise<unknown> {
  try {
    return await tool.execute(input);
  } catch (error) {
    return `Erro: ${error instanceof Error ? error.message : 'falha desconhecida'}`;
  }
}

export async function registerTools(
  context: ModelContext,
  tools: AgentTool[],
  signal: AbortSignal,
): Promise<void> {
  for (const tool of tools) {
    if (signal.aborted) return;
    try {
      await context.registerTool(
        { ...tool, execute: (input) => explainErrors(tool, input) },
        { signal },
      );
    } catch (error) {
      if (!signal.aborted) console.warn(`[WebMCP] ${tool.name} não foi registrada`, error);
    }
  }
}
