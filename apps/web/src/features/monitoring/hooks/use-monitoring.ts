import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  ApplyImageUpdateBody,
  CreateAlertChannelBody,
  CreateAlertMaintenanceBody,
  CreateAlertRuleBody,
  CreateHealthCheckBody,
  DiskCleanupTarget,
  HealthCheckHistoryRange,
  MetricsRange,
  StatusPagePublishBody,
  UpdateAlertChannelBody,
  UpdateAlertRuleBody,
  UpdateHealthCheckBody,
  UpdateStatusPageConfigBody,
} from '@vmcontrol/shared';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { monitoringApi } from '../api/monitoring.api';

export function useMetricsHistory(range: MetricsRange, liveEnabled = false) {
  return useQuery({
    queryKey: queryKeys.metrics.history(range),
    queryFn: () => monitoringApi.getHistory(range),
    refetchInterval: liveEnabled ? false : range === '15m' ? 5_000 : 30_000,
  });
}

export function useTopConsumers() {
  return useQuery({
    queryKey: queryKeys.metrics.topConsumers,
    queryFn: monitoringApi.getTopConsumers,
    refetchInterval: 10_000,
  });
}

export function useHealthCheckHistory(id: string | null, range: HealthCheckHistoryRange) {
  return useQuery({
    queryKey: queryKeys.monitoring.healthCheckHistory(id ?? 'none', range),
    queryFn: () => monitoringApi.getHealthCheckHistory(id!, range),
    enabled: Boolean(id),
    refetchInterval: 30_000,
  });
}

export function useAlertsOverview() {
  return useQuery({
    queryKey: queryKeys.monitoring.alerts,
    queryFn: monitoringApi.getAlerts,
    refetchInterval: 20_000,
  });
}

export function useImageUpdates(includeSystem = false) {
  return useQuery({
    queryKey: queryKeys.monitoring.imageUpdates(includeSystem),
    queryFn: () => monitoringApi.getImageUpdates({ includeSystem }),
    staleTime: 5 * 60_000,
  });
}

export function useApplyImageUpdateMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ApplyImageUpdateBody) => monitoringApi.applyImageUpdate(body),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['monitoring', 'image-updates'] });
      void qc.invalidateQueries({ queryKey: ['k8s'] });
      void qc.invalidateQueries({ queryKey: ['docker'] });
      toast.success(res.message);
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao aplicar atualização da imagem.'),
  });
}

export function useAlertMutations() {
  const qc = useQueryClient();
  const invalidate = () => void qc.invalidateQueries({ queryKey: queryKeys.monitoring.alerts });

  const evaluate = useMutation({
    mutationFn: monitoringApi.evaluateAlerts,
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.monitoring.alerts, data);
      toast.success('Avaliação de alertas concluída.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao avaliar regras de alerta.'),
  });

  const createChannel = useMutation({
    mutationFn: (body: CreateAlertChannelBody) => monitoringApi.createAlertChannel(body),
    onSuccess: () => {
      invalidate();
      toast.success('Canal de notificação salvo criptografado (AES-256-GCM).');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar canal de alerta.'),
  });

  const updateChannel = useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateAlertChannelBody }) =>
      monitoringApi.updateAlertChannel(id, body),
    onSuccess: () => {
      invalidate();
      toast.success('Canal atualizado.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar canal.'),
  });

  const deleteChannel = useMutation({
    mutationFn: (id: string) => monitoringApi.deleteAlertChannel(id),
    onSuccess: () => {
      invalidate();
      toast.success('Canal removido.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover canal.'),
  });

  const testChannel = useMutation({
    mutationFn: (id: string) => monitoringApi.testAlertChannel(id),
    onSuccess: (res) => {
      invalidate();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao testar canal.'),
  });

  const createRule = useMutation({
    mutationFn: (body: CreateAlertRuleBody) => monitoringApi.createAlertRule(body),
    onSuccess: () => {
      invalidate();
      toast.success('Regra de alerta criada.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao criar regra.'),
  });

  const updateRule = useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateAlertRuleBody }) =>
      monitoringApi.updateAlertRule(id, body),
    onSuccess: () => {
      invalidate();
      toast.success('Regra atualizada.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar regra.'),
  });

  const deleteRule = useMutation({
    mutationFn: (id: string) => monitoringApi.deleteAlertRule(id),
    onSuccess: () => {
      invalidate();
      toast.success('Regra removida.');
    },
    onError: (err) =>
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao remover regra.'),
  });

  const createMaintenance = useMutation({
    mutationFn: (body: CreateAlertMaintenanceBody) => monitoringApi.createAlertMaintenance(body),
    onSuccess: () => {
      invalidate();
      toast.success('Janela de manutenção ativada — alertas silenciados no período.');
    },
    onError: (err) =>
      toast.error(
        err instanceof ApiClientError ? err.message : 'Erro ao ativar janela de manutenção.',
      ),
  });

  const deleteMaintenance = useMutation({
    mutationFn: (id: string) => monitoringApi.deleteAlertMaintenance(id),
    onSuccess: () => {
      invalidate();
      toast.success('Janela de manutenção encerrada.');
    },
    onError: (err) =>
      toast.error(
        err instanceof ApiClientError ? err.message : 'Erro ao encerrar janela de manutenção.',
      ),
  });

  return {
    evaluate,
    createChannel,
    updateChannel,
    deleteChannel,
    testChannel,
    createRule,
    updateRule,
    deleteRule,
    createMaintenance,
    deleteMaintenance,
  };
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
      void qc.invalidateQueries({ queryKey: ['monitoring', 'health-checks'] });
      toast.success('Verificações HTTP atualizadas.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Falha ao executar health-checks.');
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

export function useUpdateHealthCheckMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateHealthCheckBody }) =>
      monitoringApi.updateHealthCheck(id, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.healthChecks });
      toast.success('Endpoint atualizado.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao atualizar endpoint.');
    },
  });
}

export function useStatusPageConfig() {
  return useQuery({
    queryKey: queryKeys.monitoring.statusPageConfig,
    queryFn: monitoringApi.getStatusPageConfig,
  });
}

export function useStatusPageContext() {
  return useQuery({
    queryKey: queryKeys.monitoring.statusPageContext,
    queryFn: monitoringApi.getStatusPageContext,
  });
}

export function useUpdateStatusPageConfigMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateStatusPageConfigBody) => monitoringApi.updateStatusPageConfig(body),
    onSuccess: (saved) => {
      qc.setQueryData(queryKeys.monitoring.statusPageConfig, saved);
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.statusPageContext });
      toast.success('Configuração da Status Page salva.');
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiClientError ? err.message : 'Erro ao salvar configuração da Status Page.',
      );
    },
  });
}

export function usePublishStatusPageMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: StatusPagePublishBody) => monitoringApi.publishStatusPageCloudflare(body),
    onSuccess: (res) => {
      qc.setQueryData(queryKeys.monitoring.statusPageConfig, res.config);
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.statusPageContext });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareRoutes });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
      toast.success(`Status Page publicada em ${res.publicUrl}! ${res.dnsMessage}`);
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiClientError ? err.message : 'Erro ao publicar Status Page no Cloudflare.',
      );
    },
  });
}

export function useUnpublishStatusPageMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => monitoringApi.unpublishStatusPageCloudflare(),
    onSuccess: (res) => {
      qc.setQueryData(queryKeys.monitoring.statusPageConfig, res.config);
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.statusPageContext });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareRoutes });
      void qc.invalidateQueries({ queryKey: queryKeys.monitoring.cloudflareDns });
      toast.success(res.message);
    },
    onError: (err) => {
      toast.error(
        err instanceof ApiClientError ? err.message : 'Erro ao despublicar Status Page.',
      );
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
