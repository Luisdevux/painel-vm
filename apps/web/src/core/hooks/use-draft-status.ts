import { useCallback, useRef, useState } from 'react';

/**
 * Marca se um rascunho tem mudanças não salvas. Cada edição incrementa a revisão;
 * `markSaved(rev)` só limpa `dirty` se nada mudou desde o snapshot enviado.
 */
export function useDraftStatus() {
  const [dirty, setDirty] = useState(false);
  const revisionRef = useRef(0);

  const touch = useCallback(() => {
    revisionRef.current += 1;
    setDirty(true);
  }, []);

  const discard = useCallback(() => {
    revisionRef.current += 1;
    setDirty(false);
  }, []);

  const currentRevision = useCallback(() => revisionRef.current, []);

  const markSaved = useCallback((revision: number) => {
    if (revisionRef.current === revision) setDirty(false);
  }, []);

  return { dirty, touch, discard, currentRevision, markSaved };
}
