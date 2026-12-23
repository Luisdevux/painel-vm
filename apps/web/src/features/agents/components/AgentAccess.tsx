import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isNavItemActive, NAV_ITEMS } from '@/components/layout/navigation';
import { getModelContext, registerTools } from '../lib/webmcp';

/** Atualiza título/descrição da aba e registra ferramentas read-only quando o navegador suporta WebMCP. */
export function AgentAccess() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const page = NAV_ITEMS.find((item) => isNavItemActive(item, pathname));

  useEffect(() => {
    document.title = page ? `${page.label} · VM Control` : 'VM Control';
  }, [page]);

  useEffect(() => {
    const context = getModelContext();
    if (!context) return;
    const controller = new AbortController();
    void import('../lib/agent-tools')
      .then(({ createAgentTools }) =>
        registerTools(
          context,
          createAgentTools((path) => void navigateRef.current(path)),
          controller.signal,
        ),
      )
      .catch((error: unknown) => console.warn('[WebMCP] ferramentas indisponíveis', error));
    return () => controller.abort();
  }, []);

  return page ? <meta name="description" content={page.description} /> : null;
}
