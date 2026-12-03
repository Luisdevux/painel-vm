import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/core/query/query-client';
import { overviewApi } from '../api/overview.api';

export function useSystemStatus() {
  return useQuery({
    queryKey: queryKeys.system.status,
    queryFn: overviewApi.getSystemStatus,
    refetchInterval: 15_000,
  });
}

export function useLatestMetrics() {
  return useQuery({
    queryKey: queryKeys.metrics.latest,
    queryFn: overviewApi.getLatestMetrics,
    refetchInterval: 5_000,
  });
}

export function usePanelPreferences() {
  return useQuery({
    queryKey: queryKeys.system.preferences,
    queryFn: overviewApi.getPreferences,
    staleTime: 60_000,
  });
}

export function useUpdatePanelPreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: overviewApi.updatePreferences,
    onSuccess: (updated) => {
      qc.setQueryData(queryKeys.system.preferences, updated);
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
    },
  });
}
