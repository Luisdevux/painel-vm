import type {
  AddAllowedEmailBody,
  AllowedEmailsResponse,
  AuthSession,
  ChangePinBody,
  ResetUserPinResponse,
  SetupPinBody,
  SudoStatus,
  UnlockSudoBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const authApi = {
  getSession: () => apiClient.get<AuthSession>('/api/auth/session'),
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
};
