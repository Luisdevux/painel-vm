import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CreateHealthCheckBody, DiskCleanupTarget, MetricsRange } from '@vmcontrol/shared';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { monitoringApi } from '../api/monitoring.api';

export function useMetricsHistory(range: MetricsRange) {
  return useQuery({
    queryKey: queryKeys.metrics.history(range),
    queryFn: () => monitoringApi.getHistory(range),
    refetchInterval: range === '15m' ? 5_000 : 30_000,
  });
}

export function useDiskOverview() {
  return useQuery({
    queryKey: queryKeys.monitoring.disk,
    queryFn: monitoringApi.getDisk,
    staleTime: 30_000,
  });
}

export function useDiskCleanupMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (target: DiskCleanupTarget) => monitoringApi.cleanupDisk({ target }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.disk });
      if (res.ok) {
        toast.success(res.messages.join(' ') || 'Limpeza concluída com sucesso.');
      } else {
        toast.warning(res.messages.join(' ') || 'Limpeza concluída com avisos.');
      }
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao executar limpeza.');
    },
  });
}

export function useCloudflareStatus() {
  return useQuery({
    queryKey: queryKeys.monitoring.cloudflare,
    queryFn: monitoringApi.getCloudflare,
    refetchInterval: 20_000,
  });
}

export function useHealthChecks() {
  return useQuery({
    queryKey: queryKeys.monitoring.healthChecks,
    queryFn: monitoringApi.getHealthChecks,
    refetchInterval: 30_000,
  });
}

export function useRunHealthChecksMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: monitoringApi.runHealthChecks,
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.monitoring.healthChecks, data);
      toast.success('Verificações HTTP atualizadas.');
    },
    onError: () => {
      toast.error('Falha ao executar health-checks.');
    },
  });
}

export function useCreateHealthCheckMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateHealthCheckBody) => monitoringApi.createHealthCheck(body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.healthChecks });
      toast.success('Endpoint adicionado ao monitoramento.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao cadastrar endpoint.');
    },
  });
}

export function useDeleteHealthCheckMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => monitoringApi.deleteHealthCheck(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.healthChecks });
      toast.success('Endpoint removido.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover endpoint.');
    },
  });
}
