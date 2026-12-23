import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ThemeMode, UserAppearance } from '@vmcontrol/shared';
import {
  applyAppearanceToDom,
  DEFAULT_APPEARANCE,
  readStoredAppearance,
  sameAppearance,
  writeStoredAppearance,
} from '@/core/theme/appearance';

interface ThemeContextValue {
  /** Atalho legado compatível com consumidores que leem apenas dark/light. */
  theme: ThemeMode;
  toggleTheme: () => void;
  appearance: UserAppearance;
  setAppearance: (next: UserAppearance) => void;
  patchAppearance: (patch: Partial<UserAppearance>) => void;
  resetAppearance: () => void;
  /** Hidrata valor salvo na conta sem disparar re-save para o servidor. */
  hydrateFromServer: (next: UserAppearance) => void;
  /** Incrementado apenas em mudanças locais do usuário (sync com API). */
  version: number;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearanceState] = useState<UserAppearance>(readStoredAppearance);
  const [version, setVersion] = useState(0);

  useLayoutEffect(() => {
    applyAppearanceToDom(appearance);
    writeStoredAppearance(appearance);
  }, [appearance]);

  const setAppearance = useCallback((next: UserAppearance) => {
    setAppearanceState((prev) => {
      if (sameAppearance(prev, next)) return prev;
      return next;
    });
    setVersion((v) => v + 1);
  }, []);

  const patchAppearance = useCallback((patch: Partial<UserAppearance>) => {
    setAppearanceState((prev) => {
      const next = { ...prev, ...patch };
      return sameAppearance(prev, next) ? prev : next;
    });
    setVersion((v) => v + 1);
  }, []);

  const toggleTheme = useCallback(() => {
    setAppearanceState((prev) => ({
      ...prev,
      mode: prev.mode === 'dark' ? 'light' : 'dark',
    }));
    setVersion((v) => v + 1);
  }, []);

  const resetAppearance = useCallback(() => {
    setAppearanceState(DEFAULT_APPEARANCE);
    setVersion((v) => v + 1);
  }, []);

  const hydrateFromServer = useCallback((next: UserAppearance) => {
    setAppearanceState((prev) => (sameAppearance(prev, next) ? prev : next));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: appearance.mode,
      toggleTheme,
      appearance,
      setAppearance,
      patchAppearance,
      resetAppearance,
      hydrateFromServer,
      version,
    }),
    [appearance, toggleTheme, setAppearance, patchAppearance, resetAppearance, hydrateFromServer, version],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme deve ser usado dentro de ThemeProvider');
  return ctx;
}
