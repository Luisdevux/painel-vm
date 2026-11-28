import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { registerSudoRequiredHandler } from '@/core/api/api-client';
import { SudoPinDialog } from '@/features/auth/components/SudoPinDialog';
import { useAuthSession, useLockSudoMutation } from '@/features/auth/hooks/use-session';

interface SudoContextValue {
  requestSudo: () => Promise<boolean>;
  lockSudo: () => Promise<void>;
}

const SudoContext = createContext<SudoContextValue | null>(null);

export function SudoProvider({ children }: { children: ReactNode }) {
  const { data: session } = useAuthSession();
  const lockMutation = useLockSudoMutation();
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
    await lockMutation.mutateAsync();
    toast.info('Modo elevado bloqueado.');
  }, [lockMutation]);

  useEffect(() => {
    registerSudoRequiredHandler(requestSudo);
    return () => registerSudoRequiredHandler(null);
  }, [requestSudo]);

  return (
    <SudoContext.Provider value={{ requestSudo, lockSudo }}>
      {children}
      <SudoPinDialog
        open={dialogOpen}
        pinConfigured={session?.pinConfigured ?? false}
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
