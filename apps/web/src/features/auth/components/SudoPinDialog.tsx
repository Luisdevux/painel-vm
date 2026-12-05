import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Mail, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/core/query/query-client';
import { ApiClientError } from '@/core/api/api-client';
import { useSetupPinMutation, useUnlockSudoMutation } from '../hooks/use-session';

interface SudoPinDialogProps {
  open: boolean;
  pinConfigured: boolean | undefined;
  userEmail?: string;
  pinResetRequired?: boolean;
  onboarding?: boolean;
  onDismissOnboarding?: () => void;
  onResolved: (unlocked: boolean) => void;
}

function formatTtlDuration(ttlSeconds: number): string {
  if (ttlSeconds >= 60) {
    const mins = Math.round(ttlSeconds / 60);
    return mins === 1 ? '1 minuto' : `${mins} minutos`;
  }
  return `${ttlSeconds}s`;
}

export function SudoPinDialog({
  open,
  pinConfigured,
  userEmail,
  pinResetRequired = false,
  onboarding = false,
  onDismissOnboarding,
  onResolved,
}: SudoPinDialogProps) {
  const qc = useQueryClient();
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setupMutation = useSetupPinMutation();
  const unlockMutation = useUnlockSudoMutation();
  const isSubmitting = setupMutation.isPending || unlockMutation.isPending;
  const sessionLoading = pinConfigured === undefined;
  const isConfigured = pinConfigured === true;

  const reset = () => {
    setPin('');
    setConfirmPin('');
    setShowPin(false);
    setError(null);
  };

  useEffect(() => {
    if (!open) {
      reset();
    }
  }, [open]);

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      if (isSubmitting) return;
      reset();
      if (onboarding && onDismissOnboarding) {
        onDismissOnboarding();
      } else {
        onResolved(false);
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (sessionLoading || isSubmitting) return;
    setError(null);

    try {
      if (!isConfigured) {
        if (pin.length < 6) {
          setError('O PIN deve ter no mínimo 6 caracteres.');
          return;
        }
        if (/\s/.test(pin)) {
          setError('O PIN não pode conter espaços.');
          return;
        }
        if (pin !== confirmPin) {
          setError('Os PINs informados não conferem.');
          return;
        }
        await setupMutation.mutateAsync({ pin });
        try {
          const status = await unlockMutation.mutateAsync({ pin });
          toast.success(
            `PIN pessoal salvo e modo elevado ativado por ${formatTtlDuration(status.ttlSeconds)}!`,
          );
          reset();
          onResolved(true);
        } catch {
          toast.success('PIN pessoal configurado! Digite-o novamente para ativar o modo elevado.');
          reset();
          onResolved(false);
        }
        return;
      }

      const status = await unlockMutation.mutateAsync({ pin });
      toast.success(`Modo elevado ativado por ${formatTtlDuration(status.ttlSeconds)}.`);
      reset();
      onResolved(true);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'PIN_NOT_CONFIGURED') {
          void qc.invalidateQueries({ queryKey: queryKeys.auth.session });
        }
        setError(err.message);
      } else {
        setError('Erro ao validar o PIN.');
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent>
        <DialogHeader>
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-500">
            {isConfigured ? <ShieldAlert className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}
          </div>
          <DialogTitle>
            {sessionLoading
              ? 'Verificando sessão...'
              : isConfigured
                ? 'Desbloquear Modo Elevado (PIN)'
                : pinResetRequired
                  ? 'Crie seu Novo PIN Pessoal'
                  : onboarding
                    ? 'Bem-vindo! Crie seu PIN Pessoal'
                    : 'Configurar PIN Pessoal'}
          </DialogTitle>
          <DialogDescription>
            {sessionLoading
              ? 'Aguarde um instante enquanto verificamos o status do seu PIN.'
              : isConfigured
                ? 'Operações críticas (terminal root, firewall, modo Raiz /, deploys e exclusões) exigem seu PIN pessoal.'
                : 'Cada e-mail autorizado possui seu próprio PIN individual (mínimo 6 caracteres) — nunca compartilhado com outros usuários.'}
          </DialogDescription>
        </DialogHeader>

        {userEmail && (
          <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-1.5 text-xs">
            <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="text-muted-foreground">Conta:</span>
            <span className="truncate font-mono font-medium text-foreground">{userEmail}</span>
          </div>
        )}

        {pinResetRequired && !isConfigured && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            Seu PIN foi resetado pelo administrador principal. Defina um novo PIN pessoal para usar ações administrativas.
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="sudo-pin-input">
              {isConfigured ? 'Seu PIN Pessoal' : 'Novo PIN Pessoal'}
            </label>
            <div className="relative">
              <Input
                id="sudo-pin-input"
                type={showPin ? 'text' : 'password'}
                autoFocus
                disabled={sessionLoading || isSubmitting}
                autoComplete={isConfigured ? 'current-password' : 'new-password'}
                placeholder="••••••"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="pr-10 font-mono tracking-widest"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPin((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
                aria-label={showPin ? 'Ocultar PIN' : 'Mostrar PIN'}
              >
                {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {!sessionLoading && !isConfigured && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="sudo-pin-confirm">
                Confirmar PIN Pessoal
              </label>
              <Input
                id="sudo-pin-confirm"
                type={showPin ? 'text' : 'password'}
                disabled={isSubmitting}
                autoComplete="new-password"
                placeholder="••••••"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
                className="font-mono tracking-widest"
              />
            </div>
          )}

          {error && <p className="text-xs font-medium text-destructive">{error}</p>}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => handleClose(false)}
            >
              {onboarding && !isConfigured ? 'Configurar depois' : 'Cancelar'}
            </Button>
            <Button type="submit" disabled={sessionLoading || isSubmitting || !pin}>
              {isSubmitting
                ? 'Validando...'
                : isConfigured
                  ? 'Ativar Modo Elevado'
                  : 'Salvar PIN e Ativar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
