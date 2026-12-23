import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Mantém a aba/seção ativa sincronizada na URL (`?secao=...`). */
export function useSectionTab<T extends string>(
  valid: readonly T[],
  fallback: T,
  paramName = 'secao',
): [T, (next: T) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get(paramName) as T | null;
  const active = raw && valid.includes(raw) ? raw : fallback;

  const setActive = useCallback(
    (next: T) => {
      setParams(
        (prev) => {
          const copy = new URLSearchParams(prev);
          if (next === fallback) copy.delete(paramName);
          else copy.set(paramName, next);
          return copy;
        },
        { replace: true },
      );
    },
    [fallback, paramName, setParams],
  );

  return [active, setActive];
}
