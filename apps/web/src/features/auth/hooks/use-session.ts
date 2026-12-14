import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AuthSession } from '@vmcontrol/shared';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { authApi } from '../api/auth.api';

export function isSudoValid(session: AuthSession | null | undefined): boolean {
  if (!session?.sudoActive) return false;
  if (!session.sudoExpiresAt) return true;
  const expMs = Date.parse(session.sudoExpiresAt);
  return Number.isFinite(expMs) && expMs > Date.now();
}

export function useAuthSession() {
  return useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: authApi.getSession,
    retry: (count, err) => {
      if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
        return false;
      }
      return count < 1;
    },
    refetchInterval: (query) => {
      if (query.state.status === 'error') {
        const err = query.state.error;
        if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) {
          return false;
        }
        return 10_000;
      }
      return 30_000;
    },
  });
}

export function useLogoutLocalMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.logoutLocal,
    onSuccess: async () => {
      qc.removeQueries({
        predicate: (q) => q.queryKey[0] !== 'auth' || q.queryKey[1] !== 'session',
      });
      await qc.resetQueries({ queryKey: queryKeys.auth.session });
      toast.info('Sessão encerrada.');
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao encerrar sessão.');
    },
  });
}

export function useSetupPinMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.setupPin,
    onSuccess: () => {
      qc.setQueryData<AuthSession>(queryKeys.auth.session, (prev) =>
        prev
          ? {
              ...prev,
              pinConfigured: true,
              pinResetRequired: false,
              pinUpdatedAt: new Date().toISOString(),
            }
          : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
      void qc.invalidateQueries({ queryKey: queryKeys.auth.allowedEmails });
    },
  });
}

export function useChangePinMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.changePin,
    onSuccess: () => {
      qc.setQueryData<AuthSession>(queryKeys.auth.session, (prev) =>
        prev
          ? {
              ...prev,
              sudoActive: false,
              sudoExpiresAt: null,
              pinUpdatedAt: new Date().toISOString(),
            }
          : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
      void qc.invalidateQueries({ queryKey: queryKeys.auth.allowedEmails });
    },
  });
}

export function useUnlockSudoMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.unlockSudo,
    onSuccess: (status) => {
      qc.setQueryData<AuthSession>(queryKeys.auth.session, (prev) =>
        prev
          ? {
              ...prev,
              pinConfigured: true,
              sudoActive: status.active,
              sudoExpiresAt: status.expiresAt,
            }
          : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
    },
  });
}

export function useLockSudoMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.lockSudo,
    onSuccess: () => {
      qc.setQueryData<AuthSession>(queryKeys.auth.session, (prev) =>
        prev ? { ...prev, sudoActive: false, sudoExpiresAt: null } : prev,
      );
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
    },
  });
}
