import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { SidebarLayout } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { DEFAULT_HIDDEN } from './navigation';

const URL = '/api/system/sidebar-layout';

/** Preferências de visibilidade da barra lateral; sincroniza na conta com fallback seguro. */
export function useSidebarLayout() {
  const qc = useQueryClient();
  const key = queryKeys.system.sidebarLayout;
  const query = useQuery({
    queryKey: key,
    queryFn: () => apiClient.get<SidebarLayout>(URL),
    staleTime: 5 * 60_000,
    refetchInterval: (q) => (q.state.status === 'error' ? 10_000 : false),
  });
  const { mutate } = useMutation({
    mutationFn: (layout: SidebarLayout) => apiClient.put<SidebarLayout>(URL, layout),
    scope: { id: 'sidebar-layout' },
    onError: () => {
      toast.error('Não deu para salvar o menu lateral no banco do painel.', { id: 'sidebar-layout' });
      void qc.invalidateQueries({ queryKey: key });
    },
  });

  const hidden = query.data?.hidden ?? DEFAULT_HIDDEN;
  const save = (next: string[] | null) => {
    void qc.cancelQueries({ queryKey: key });
    qc.setQueryData<SidebarLayout>(key, { hidden: next });
    mutate({ hidden: next });
  };

  return {
    hidden,
    isReady: query.data !== undefined,
    loadFailed: query.data === undefined && query.isError,
    isCustomized: Boolean(query.data?.hidden),
    setVisible: (id: string, isVisible: boolean) =>
      save(isVisible ? hidden.filter((h) => h !== id) : [...hidden.filter((h) => h !== id), id]),
    restoreDefault: () => save(null),
  };
}
