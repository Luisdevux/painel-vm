import { useQuery } from '@tanstack/react-query';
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
