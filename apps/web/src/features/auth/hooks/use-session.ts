import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/core/query/query-client';
import { authApi } from '../api/auth.api';

export function useAuthSession() {
  return useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: authApi.getSession,
    refetchInterval: 30_000,
  });
}

export function useSetupPinMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.setupPin,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
    },
  });
}

export function useChangePinMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.changePin,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
    },
  });
}

export function useUnlockSudoMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.unlockSudo,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
    },
  });
}

export function useLockSudoMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: authApi.lockSudo,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
    },
  });
}
