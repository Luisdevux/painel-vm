import { useState, type FormEvent } from 'react';
import { KeyRound, ShieldAlert } from 'lucide-react';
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
import { ApiClientError } from '@/core/api/api-client';
import { useSetupPinMutation, useUnlockSudoMutation } from '../hooks/use-session';

interface SudoPinDialogProps {
  open: boolean;
  pinConfigured: boolean;
  onResolved: (unlocked: boolean) => void;
}

export function SudoPinDialog({ open, pinConfigured, onResolved }: SudoPinDialogProps) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);

  const setupMutation = useSetupPinMutation();
  const unlockMutation = useUnlockSudoMutation();
  const isSubmitting = setupMutation.isPending || unlockMutation.isPending;

  const reset = () => {
    setPin('');
    setConfirmPin('');
    setError(null);
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      reset();
      onResolved(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      if (!pinConfigured) {
        if (pin.length < 6) {
          setError('O PIN deve ter no mínimo 6 caracteres.');
          return;
        }
        if (pin !== confirmPin) {
          setError('Os PINs informados não conferem.');
          return;
        }
        await setupMutation.mutateAsync({ pin });
        await unlockMutation.mutateAsync({ pin });
        toast.success('PIN configurado e modo elevado ativado!');
      } else {
        await unlockMutation.mutateAsync({ pin });
        toast.success('Modo elevado ativado por 5 minutos.');
      }
      reset();
      onResolved(true);
    } catch (err) {
      if (err instanceof ApiClientError) {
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
            {pinConfigured ? <ShieldAlert className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}
          </div>
          <DialogTitle>
            {pinConfigured ? 'Desbloquear Modo Elevado (PIN)' : 'Configurar PIN de Segurança'}
          </DialogTitle>
          <DialogDescription>
            {pinConfigured
              ? 'Operações críticas (terminal root, firewall, modo Raiz /, reboot e exclusões) exigem seu PIN.'
              : 'Defina um PIN pessoal (mínimo 6 caracteres) para proteger ações administrativas sensíveis.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="sudo-pin-input">
              {pinConfigured ? 'PIN de Segurança' : 'Novo PIN'}
            </label>
            <Input
              id="sudo-pin-input"
              type="password"
              autoFocus
              autoComplete="current-password"
              placeholder="••••••"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              className="font-mono tracking-widest"
            />
          </div>

          {!pinConfigured && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground" htmlFor="sudo-pin-confirm">
                Confirmar PIN
              </label>
              <Input
                id="sudo-pin-confirm"
                type="password"
                autoComplete="new-password"
                placeholder="••••••"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
                className="font-mono tracking-widest"
              />
            </div>
          )}

          {error && <p className="text-xs font-medium text-destructive">{error}</p>}

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => handleClose(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={isSubmitting || !pin}>
              {isSubmitting
                ? 'Validando...'
                : pinConfigured
                  ? 'Ativar Modo Elevado'
                  : 'Salvar PIN e Ativar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
