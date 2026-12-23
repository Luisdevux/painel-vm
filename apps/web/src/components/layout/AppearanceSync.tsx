import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UserAppearanceResponse } from '@vmcontrol/shared';
import { useTheme } from '@/app/providers/ThemeProvider';
import { queryKeys } from '@/core/query/query-client';
import { overviewApi } from '@/features/overview/api/overview.api';

/**
 * Sincroniza a aparência global do painel com a conta do usuário no MongoDB.
 * Montado dentro de AppShell (pós-AuthGate) para nunca chamar a API antes do login.
 */
export function AppearanceSync() {
  const qc = useQueryClient();
  const { appearance, version, hydrateFromServer } = useTheme();
  const hydratedRef = useRef(false);
  const lastSavedVersionRef = useRef(0);

  const query = useQuery({
    queryKey: queryKeys.system.appearance,
    queryFn: overviewApi.getAppearance,
    staleTime: Infinity,
  });

  const save = useMutation({
    mutationFn: (body: UserAppearanceResponse) => overviewApi.saveAppearance(body),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.system.appearance, data);
    },
    onError: () => {
      // Banco offline / 503: mantém salvo localmente sem poluir com toast
    },
  });

  useEffect(() => {
    if (hydratedRef.current || !query.isSuccess) return;
    hydratedRef.current = true;
    if (query.data.appearance && version === 0) {
      hydrateFromServer(query.data.appearance);
    }
  }, [query.isSuccess, query.data, version, hydrateFromServer]);

  const { mutate: saveMutate } = save;

  useEffect(() => {
    if (version === 0 || version === lastSavedVersionRef.current) return;
    const timer = window.setTimeout(() => {
      lastSavedVersionRef.current = version;
      saveMutate({ appearance });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [appearance, version, saveMutate]);

  return null;
}
