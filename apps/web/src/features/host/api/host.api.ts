import type {
  AddKnownHostBody,
  AddSshKeyBody,
  AddUfwRuleBody,
  AptActionBody,
  AptPackagesBody,
  AptSearchItem,
  AptStatusResponse,
  CheckoutGitBranchBody,
  CloneGitRepoBody,
  CommandOutputResponse,
  CreateCronJobBody,
  CreateDeployWebhookBody,
  CreateDeployWebhookResponse,
  CronListResponse,
  CronRunResult,
  DeployWebhookRun,
  DeployWebhooksOverview,
  DeployWebhookView,
  DmesgResponse,
  Fail2BanBanBody,
  Fail2BanUnbanBody,
  GitRepoDetailsResponse,
  GitRepoSummary,
  HostSystemInfoResponse,
  JournalResponse,
  KeepAliveActionBody,
  NetworkDiagnosticBody,
  NetworkOverviewResponse,
  OracleKeepAliveControl,
  ProcessListResponse,
  RebootHostBody,
  ResizeSwapBody,
  RotateDeployWebhookSecretResponse,
  SaveSystemdUnitBody,
  SecurityIntrusionsResponse,
  SecurityPostureResponse,
  SelfUpdateRollbackBody,
  SelfUpdateStatusResponse,
  SelfUpdateTriggerResponse,
  SignalProcessBody,
  SshAuthorizedKey,
  SystemdActionBody,
  SystemdUnit,
  SystemdUnitDetails,
  SystemdUnitFileResponse,
  ToggleCronJobBody,
  UfwBanIpBody,
  UfwStatus,
  UfwToggleBody,
  UpdateCronJobBody,
  UpdateDeployWebhookBody,
  UpdateHostnameBody,
  UpdateHostsFileBody,
  UpdateTimezoneBody,
  VmSshIdentityResponse,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const hostApi = {
  getProcesses: (limit = 150) => apiClient.get<ProcessListResponse>(`/api/host/processes?limit=${limit}`),
  signalProcess: (pid: number, body: SignalProcessBody) =>
    apiClient.post<{ ok: boolean }>(`/api/host/processes/${pid}/signal`, body),

  getServices: () => apiClient.get<SystemdUnit[]>('/api/host/services'),
  getUnitDetails: (unit: string) =>
    apiClient.get<SystemdUnitDetails>(`/api/host/services/${encodeURIComponent(unit)}/details`),
  serviceAction: (unit: string, body: SystemdActionBody) =>
    apiClient.post<{ ok: boolean }>(`/api/host/services/${encodeURIComponent(unit)}/action`, body),
  getUnitFile: (unit: string) =>
    apiClient.get<SystemdUnitFileResponse>(`/api/host/services/${encodeURIComponent(unit)}/file`),
  saveUnitFile: (body: SaveSystemdUnitBody) =>
    apiClient.put<SystemdUnitFileResponse>('/api/host/services/file', body),
  deleteUnitFile: (unit: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/host/services/${encodeURIComponent(unit)}/file`),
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
  updateCron: (index: number, body: UpdateCronJobBody) =>
    apiClient.put<CronListResponse>(`/api/host/cron/${index}`, body),
  toggleCron: (index: number, body: ToggleCronJobBody) =>
    apiClient.patch<CronListResponse>(`/api/host/cron/${index}`, body),
  deleteCron: (index: number) => apiClient.delete<CronListResponse>(`/api/host/cron/${index}`),
  runCron: (index: number) => apiClient.post<CronRunResult>(`/api/host/cron/${index}/run`),

  getPackages: () => apiClient.get<AptStatusResponse>('/api/host/packages'),
  searchPackages: (q: string) =>
    apiClient.get<AptSearchItem[]>(`/api/host/packages/search?q=${encodeURIComponent(q)}`),
  aptAction: (body: AptActionBody) =>
    apiClient.post<CommandOutputResponse>('/api/host/packages/action', body),
  installPackages: (body: AptPackagesBody) =>
    apiClient.post<CommandOutputResponse>('/api/host/packages/install', body),
  removePackages: (body: AptPackagesBody) =>
    apiClient.post<CommandOutputResponse>('/api/host/packages/remove', body),
  rebootHost: (body: RebootHostBody) =>
    apiClient.post<{ scheduled: boolean; message: string }>('/api/host/power/reboot', body),

  getNetwork: () => apiClient.get<NetworkOverviewResponse>('/api/host/network'),
  addUfwRule: (body: AddUfwRuleBody) => apiClient.post<UfwStatus>('/api/host/network/ufw', body),
  deleteUfwRule: (ruleNumber: number) =>
    apiClient.delete<UfwStatus>(`/api/host/network/ufw/${ruleNumber}`),
  toggleUfw: (body: UfwToggleBody) => apiClient.post<UfwStatus>('/api/host/network/ufw/toggle', body),
  banIpUfw: (body: UfwBanIpBody) => apiClient.post<UfwStatus>('/api/host/network/ufw/ban-ip', body),
  getIntrusions: () => apiClient.get<SecurityIntrusionsResponse>('/api/host/network/intrusions'),
  banFail2ban: (body: Fail2BanBanBody) =>
    apiClient.post<{ ok: boolean }>('/api/host/network/fail2ban/ban', body),
  unbanFail2ban: (body: Fail2BanUnbanBody) =>
    apiClient.post<{ ok: boolean }>('/api/host/network/fail2ban/unban', body),
  getSshIdentity: () => apiClient.get<VmSshIdentityResponse>('/api/host/network/ssh-identity'),
  generateSshIdentity: () =>
    apiClient.post<VmSshIdentityResponse>('/api/host/network/ssh-identity/generate'),
  addKnownHost: (body: AddKnownHostBody) =>
    apiClient.post<VmSshIdentityResponse>('/api/host/network/known-hosts', body),
  getSecurityPosture: () =>
    apiClient.get<SecurityPostureResponse>('/api/host/network/security-posture'),
  addSshKey: (body: AddSshKeyBody) =>
    apiClient.post<SshAuthorizedKey[]>('/api/host/network/ssh-keys', body),
  removeSshKey: (index: number) =>
    apiClient.delete<SshAuthorizedKey[]>(`/api/host/network/ssh-keys/${index}`),
  runDiagnostic: (body: NetworkDiagnosticBody) =>
    apiClient.post<CommandOutputResponse>('/api/host/network/diagnostic', body),

  getSystemInfo: () => apiClient.get<HostSystemInfoResponse>('/api/host/system-info'),
  getDmesg: (onlyErrors = false, lines = 200) =>
    apiClient.get<DmesgResponse>(`/api/host/dmesg?onlyErrors=${onlyErrors}&lines=${lines}`),
  updateHostname: (body: UpdateHostnameBody) =>
    apiClient.put<{ ok: boolean }>('/api/host/system/hostname', body),
  updateTimezone: (body: UpdateTimezoneBody) =>
    apiClient.put<{ ok: boolean }>('/api/host/system/timezone', body),
  saveHostsFile: (body: UpdateHostsFileBody) =>
    apiClient.put<{ ok: boolean }>('/api/host/system/hosts', body),
  resizeSwap: (body: ResizeSwapBody) =>
    apiClient.post<{ ok: boolean; message: string }>('/api/host/system/swap', body),
  controlKeepAlive: (body: KeepAliveActionBody) =>
    apiClient.post<OracleKeepAliveControl>('/api/host/system/keepalive', body),

  getSelfUpdateStatus: (fetchRemote = false) =>
    apiClient.get<SelfUpdateStatusResponse>(`/api/host/self-update/status?fetch=${fetchRemote}`),
  triggerSelfUpdate: () => apiClient.post<SelfUpdateTriggerResponse>('/api/host/self-update/run'),
  rollbackSelfUpdate: (body: SelfUpdateRollbackBody) =>
    apiClient.post<SelfUpdateTriggerResponse>('/api/host/self-update/rollback', body),
  listGitRepos: () => apiClient.get<GitRepoSummary[]>('/api/host/git/repos'),
  getGitRepoDetails: (name: string) =>
    apiClient.get<GitRepoDetailsResponse>(`/api/host/git/repos/${encodeURIComponent(name)}`),
  fetchGitRepo: (name: string) =>
    apiClient.post<CommandOutputResponse>(`/api/host/git/repos/${encodeURIComponent(name)}/fetch`),
  pullGitRepo: (name: string) =>
    apiClient.post<CommandOutputResponse>(`/api/host/git/repos/${encodeURIComponent(name)}/pull`),
  checkoutGitBranch: (name: string, body: CheckoutGitBranchBody) =>
    apiClient.post<CommandOutputResponse>(
      `/api/host/git/repos/${encodeURIComponent(name)}/checkout`,
      body,
    ),
  cloneGitRepo: (body: CloneGitRepoBody) =>
    apiClient.post<CommandOutputResponse>('/api/host/git/clone', body),
  getGitWebhooks: () => apiClient.get<DeployWebhooksOverview>('/api/host/git/webhooks'),
  createGitWebhook: (body: CreateDeployWebhookBody) =>
    apiClient.post<CreateDeployWebhookResponse>('/api/host/git/webhooks', body),
  updateGitWebhook: (id: string, body: UpdateDeployWebhookBody) =>
    apiClient.patch<DeployWebhookView>(`/api/host/git/webhooks/${encodeURIComponent(id)}`, body),
  rotateGitWebhookSecret: (id: string) =>
    apiClient.post<RotateDeployWebhookSecretResponse>(
      `/api/host/git/webhooks/${encodeURIComponent(id)}/rotate-secret`,
    ),
  triggerGitWebhook: (id: string) =>
    apiClient.post<DeployWebhookRun>(
      `/api/host/git/webhooks/${encodeURIComponent(id)}/trigger`,
    ),
  deleteGitWebhook: (id: string) =>
    apiClient.delete<{ ok: boolean }>(`/api/host/git/webhooks/${encodeURIComponent(id)}`),
};
