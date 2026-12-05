import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ApiClientError, registerSudoRequiredHandler } from '@/core/api/api-client';
import { SudoPinDialog } from '@/features/auth/components/SudoPinDialog';
import { useAuthSession, useLockSudoMutation } from '@/features/auth/hooks/use-session';

interface SudoContextValue {
  requestSudo: () => Promise<boolean>;
  lockSudo: () => Promise<void>;
}

const SudoContext = createContext<SudoContextValue | null>(null);

function onboardingStorageKey(email: string): string {
  return `vmcontrol-pin-onboarding-dismissed:${email.toLowerCase()}`;
}

export function SudoProvider({ children }: { children: ReactNode }) {
  const { data: session } = useAuthSession();
  const { mutateAsync: lockSudoAsync } = useLockSudoMutation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [isOnboardingMode, setIsOnboardingMode] = useState(false);
  const onboardingCheckedForRef = useRef<string | null>(null);
  const resolversRef = useRef<Array<(unlocked: boolean) => void>>([]);

  // Limpa modal e promises pendentes se a sessão encerrar ou ao desmontar
  useEffect(() => {
    if (!session?.authenticated) {
      onboardingCheckedForRef.current = null;
      setIsOnboardingMode(false);
      setDialogOpen(false);
      const pending = resolversRef.current.splice(0);
      pending.forEach((resolve) => resolve(false));
    }
  }, [session?.authenticated]);

  useEffect(() => {
    return () => {
      const pending = resolversRef.current.splice(0);
      pending.forEach((resolve) => resolve(false));
    };
  }, []);

  // Primeiro acesso: se o e-mail logado ainda não possui PIN pessoal configurado,
  // abre o modal amigável de criação uma vez por aba/sessão
  useEffect(() => {
    if (!session?.authenticated || !session.email) return;
    if (session.pinConfigured) {
      setIsOnboardingMode(false);
      return;
    }
    const emailKey = `${session.email.toLowerCase()}:${session.pinResetRequired ? 'reset' : 'new'}`;
    if (onboardingCheckedForRef.current === emailKey) return;
    onboardingCheckedForRef.current = emailKey;

    try {
      const dismissed = window.sessionStorage.getItem(onboardingStorageKey(session.email));
      if (dismissed === '1' && !session.pinResetRequired) return;
    } catch {
      // sessionStorage indisponível
    }
    setIsOnboardingMode(true);
    setDialogOpen(true);
  }, [session?.authenticated, session?.email, session?.pinConfigured, session?.pinResetRequired]);

  const requestSudo = useCallback(() => {
    setIsOnboardingMode(false);
    setDialogOpen(true);
    return new Promise<boolean>((resolve) => {
      resolversRef.current.push(resolve);
    });
  }, []);

  const handleDismissOnboarding = useCallback(() => {
    if (session?.email) {
      try {
        window.sessionStorage.setItem(onboardingStorageKey(session.email), '1');
      } catch {
        // noop
      }
    }
    setIsOnboardingMode(false);
    setDialogOpen(false);
    const pending = resolversRef.current.splice(0);
    pending.forEach((resolve) => resolve(false));
  }, [session?.email]);

  const handleResolved = useCallback((unlocked: boolean) => {
    setIsOnboardingMode(false);
    setDialogOpen(false);
    const pending = resolversRef.current.splice(0);
    pending.forEach((resolve) => resolve(unlocked));
  }, []);

  const lockSudo = useCallback(async () => {
    try {
      await lockSudoAsync();
      toast.info('Modo elevado bloqueado.');
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : 'Erro ao bloquear modo elevado.');
    }
  }, [lockSudoAsync]);

  useEffect(() => {
    registerSudoRequiredHandler(requestSudo);
    return () => registerSudoRequiredHandler(null);
  }, [requestSudo]);

  return (
    <SudoContext.Provider value={{ requestSudo, lockSudo }}>
      {children}
      <SudoPinDialog
        open={dialogOpen}
        pinConfigured={session?.pinConfigured}
        userEmail={session?.email}
        pinResetRequired={session?.pinResetRequired}
        onboarding={isOnboardingMode}
        onDismissOnboarding={handleDismissOnboarding}
        onResolved={handleResolved}
      />
    </SudoContext.Provider>
  );
}

export function useSudo() {
  const ctx = useContext(SudoContext);
  if (!ctx) throw new Error('useSudo deve ser usado dentro de SudoProvider');
  return ctx;
}
