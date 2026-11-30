import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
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

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  /** Quando informado, exige que o usuário digite exatamente este texto para liberar a confirmação. */
  requireTypedText?: string;
}

type ConfirmFn = (options: ConfirmOptions | string) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ConfirmOptions | null>(null);
  const [typed, setTyped] = useState('');
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((accepted: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setState(null);
    setTyped('');
    resolve?.(accepted);
  }, []);

  useEffect(() => {
    return () => {
      resolverRef.current?.(false);
      resolverRef.current = null;
    };
  }, []);

  const confirm: ConfirmFn = useCallback((raw) => {
    const opts: ConfirmOptions =
      typeof raw === 'string'
        ? { title: 'Confirmar ação', description: raw, variant: 'destructive' }
        : raw;

    return new Promise<boolean>((resolve) => {
      if (resolverRef.current) {
        resolverRef.current(false);
      }
      resolverRef.current = resolve;
      setTyped('');
      setState(opts);
    });
  }, []);

  const isDestructive = (state?.variant ?? 'destructive') === 'destructive';
  const required = state?.requireTypedText?.trim() ?? '';
  const canConfirm = !required || typed.trim() === required;

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={Boolean(state)}
        onOpenChange={(open) => {
          if (!open) settle(false);
        }}
      >
        <DialogContent className="max-w-md">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canConfirm) settle(true);
            }}
          >
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-sm">
                {isDestructive && <AlertTriangle className="h-4 w-4 shrink-0 text-rose-500" />}
                {state?.title}
              </DialogTitle>
              {state?.description && (
                <DialogDescription className="whitespace-pre-line text-xs">
                  {state.description}
                </DialogDescription>
              )}
            </DialogHeader>

            {required && (
              <div className="space-y-1.5 text-xs">
                <p className="text-muted-foreground">
                  Digite <strong className="font-mono text-foreground">{required}</strong> para confirmar:
                </p>
                <Input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder={required}
                  className="font-mono text-xs"
                  autoFocus
                />
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => settle(false)}>
                {state?.cancelLabel ?? 'Cancelar'}
              </Button>
              <Button
                type="submit"
                variant={isDestructive ? 'destructive' : 'default'}
                size="sm"
                disabled={!canConfirm}
              >
                {state?.confirmLabel ?? 'Confirmar'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error('useConfirm deve ser usado dentro de ConfirmProvider.');
  }
  return ctx;
}
