import { describe, expect, it, vi } from 'vitest';
import { createAgentTools } from './agent-tools';
import { STATUS_SOURCES } from './status-sources';

describe('agent-tools (WebMCP)', () => {
  it('expõe apenas ferramentas read-only e sem endpoints de mutação/segredo', () => {
    const navigate = vi.fn();
    const tools = createAgentTools(navigate);
    expect(tools.length).toBeGreaterThanOrEqual(4);
    for (const tool of tools) {
      expect(tool.annotations.readOnlyHint).toBe(true);
    }
    for (const src of STATUS_SOURCES) {
      expect(src.path.startsWith('/api/')).toBe(true);
      expect(src.path).not.toMatch(/secret|reveal|pin|password|token|export/i);
    }
  });

  it('navega corretamente em open_page e rejeita rota inválida', async () => {
    const navigate = vi.fn();
    const open = createAgentTools(navigate).find((t) => t.name === 'open_page')!;
    const ok = await open.execute({ path: '/map' });
    expect(navigate).toHaveBeenCalledWith('/map');
    expect(String(ok)).toContain('Mapa da VPS');
    await expect(open.execute({ path: '/inexistente' })).rejects.toThrow('Valor inválido');
  });

  it('busca e lê tópicos da documentação interna', async () => {
    const tools = createAgentTools(vi.fn());
    const search = tools.find((t) => t.name === 'search_guide')!;
    const res = await search.execute({ query: 'oomkilled' });
    expect(String(res)).toContain('OOMKilled');
  });
});
