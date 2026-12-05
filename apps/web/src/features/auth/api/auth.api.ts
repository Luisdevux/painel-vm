import type {
  AddAllowedEmailBody,
  AllowedEmailsResponse,
  AuthSession,
  ChangePinBody,
  CloudflareAccessSyncResult,
  LocalAuthChangePasswordBody,
  LocalAuthLoginBody,
  LocalAuthSetupBody,
  LocalAuthSetUserPasswordBody,
  LocalAuthStatusResponse,
  ResetUserPinResponse,
  SetupPinBody,
  SudoStatus,
  UnlockSudoBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const authApi = {
  getSession: () => apiClient.get<AuthSession>('/api/auth/session'),
  getLocalStatus: () => apiClient.get<LocalAuthStatusResponse>('/api/auth/local/status'),
  setupLocalOwner: (body: LocalAuthSetupBody) =>
    apiClient.post<{ ok: boolean; email: string }>('/api/auth/local/setup', body),
  loginLocal: (body: LocalAuthLoginBody) =>
    apiClient.post<{ ok: boolean; email: string }>('/api/auth/local/login', body),
  logoutLocal: () => apiClient.post<{ ok: boolean }>('/api/auth/local/logout'),
  changeLocalPassword: (body: LocalAuthChangePasswordBody) =>
    apiClient.post<{ ok: boolean }>('/api/auth/local/change-password', body),
  setUserLocalPassword: (email: string, body: LocalAuthSetUserPasswordBody) =>
    apiClient.post<{ ok: boolean; email: string }>(
      `/api/auth/allowed-emails/${encodeURIComponent(email)}/set-password`,
      body,
    ),
  setupPin: (body: SetupPinBody) => apiClient.post<{ ok: boolean }>('/api/auth/pin/setup', body),
  changePin: (body: ChangePinBody) => apiClient.post<{ ok: boolean }>('/api/auth/pin/change', body),
  unlockSudo: (body: UnlockSudoBody) =>
    apiClient.post<SudoStatus>('/api/auth/sudo/unlock', body, { skipSudoRetry: true }),
  lockSudo: () => apiClient.post<SudoStatus>('/api/auth/sudo/lock', undefined, { skipSudoRetry: true }),
  listAllowedEmails: () => apiClient.get<AllowedEmailsResponse>('/api/auth/allowed-emails'),
  addAllowedEmail: (body: AddAllowedEmailBody) =>
    apiClient.post<AllowedEmailsResponse>('/api/auth/allowed-emails', body),
  removeAllowedEmail: (email: string) =>
    apiClient.delete<AllowedEmailsResponse>(
      `/api/auth/allowed-emails/${encodeURIComponent(email)}`,
    ),
  resetUserPin: (email: string) =>
    apiClient.post<ResetUserPinResponse>(
      `/api/auth/allowed-emails/${encodeURIComponent(email)}/reset-pin`,
    ),
  syncAllowedEmailsCloudflare: () =>
    apiClient.post<CloudflareAccessSyncResult>('/api/auth/allowed-emails/sync-cloudflare'),
};
