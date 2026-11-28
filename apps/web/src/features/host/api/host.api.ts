import type {
  AddSshKeyBody,
  AddUfwRuleBody,
  AptActionBody,
  AptStatusResponse,
  CommandOutputResponse,
  CreateCronJobBody,
  CronListResponse,
  CronRunResult,
  JournalResponse,
  NetworkDiagnosticBody,
  NetworkOverviewResponse,
  ProcessListResponse,
  RebootHostBody,
  SignalProcessBody,
  SshAuthorizedKey,
  SystemdActionBody,
  SystemdUnit,
  ToggleCronJobBody,
  UfwStatus,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const hostApi = {
  getProcesses: (limit = 150) => apiClient.get<ProcessListResponse>(`/api/host/processes?limit=${limit}`),
  signalProcess: (pid: number, body: SignalProcessBody) =>
    apiClient.post<{ ok: boolean }>(`/api/host/processes/${pid}/signal`, body),

  getServices: () => apiClient.get<SystemdUnit[]>('/api/host/services'),
  serviceAction: (unit: string, body: SystemdActionBody) =>
    apiClient.post<{ ok: boolean }>(`/api/host/services/${encodeURIComponent(unit)}/action`, body),
  getJournal: (params: { unit?: string; priority: string; lines: number }) => {
    const q = new URLSearchParams({
      priority: params.priority,
      lines: String(params.lines),
    });
    if (params.unit?.trim()) q.set('unit', params.unit.trim());
    return apiClient.get<JournalResponse>(`/api/host/journal?${q.toString()}`);
  },

  getCron: () => apiClient.get<CronListResponse>('/api/host/cron'),
  createCron: (body: CreateCronJobBody) => apiClient.post<CronListResponse>('/api/host/cron', body),
  toggleCron: (index: number, body: ToggleCronJobBody) =>
    apiClient.patch<CronListResponse>(`/api/host/cron/${index}`, body),
  deleteCron: (index: number) => apiClient.delete<CronListResponse>(`/api/host/cron/${index}`),
  runCron: (index: number) => apiClient.post<CronRunResult>(`/api/host/cron/${index}/run`),

  getPackages: () => apiClient.get<AptStatusResponse>('/api/host/packages'),
  aptAction: (body: AptActionBody) =>
    apiClient.post<CommandOutputResponse>('/api/host/packages/action', body),
  rebootHost: (body: RebootHostBody) =>
    apiClient.post<{ scheduled: boolean; message: string }>('/api/host/power/reboot', body),

  getNetwork: () => apiClient.get<NetworkOverviewResponse>('/api/host/network'),
  addUfwRule: (body: AddUfwRuleBody) => apiClient.post<UfwStatus>('/api/host/network/ufw', body),
  deleteUfwRule: (ruleNumber: number) =>
    apiClient.delete<UfwStatus>(`/api/host/network/ufw/${ruleNumber}`),
  addSshKey: (body: AddSshKeyBody) =>
    apiClient.post<SshAuthorizedKey[]>('/api/host/network/ssh-keys', body),
  removeSshKey: (index: number) =>
    apiClient.delete<SshAuthorizedKey[]>(`/api/host/network/ssh-keys/${index}`),
  runDiagnostic: (body: NetworkDiagnosticBody) =>
    apiClient.post<CommandOutputResponse>('/api/host/network/diagnostic', body),
};
