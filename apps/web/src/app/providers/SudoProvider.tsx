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

export function SudoProvider({ children }: { children: ReactNode }) {
  const { data: session } = useAuthSession();
  const { mutateAsync: lockSudoAsync } = useLockSudoMutation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const resolversRef = useRef<Array<(unlocked: boolean) => void>>([]);

  const requestSudo = useCallback(() => {
    setDialogOpen(true);
    return new Promise<boolean>((resolve) => {
      resolversRef.current.push(resolve);
    });
  }, []);

  const handleResolved = useCallback((unlocked: boolean) => {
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
