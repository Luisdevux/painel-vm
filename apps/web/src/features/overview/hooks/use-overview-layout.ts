import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { OverviewLayout, OverviewWidget } from '@vmcontrol/shared';
import { useAuthSession } from '@/features/auth/hooks/use-session';
import { queryKeys } from '@/core/query/query-client';
import { overviewApi } from '../api/overview.api';
import { parseStoredLayout, resolveWidgets } from '../lib/overview-layout';

const SAVE_DELAY_MS = 500;
const unsavedKey = (email: string) => `vmcontrol-overview-unsaved-v1:${email}`;

function readUnsaved(email: string): OverviewLayout | null {
  try {
    return parseStoredLayout(window.localStorage.getItem(unsavedKey(email)));
  } catch {
    return null;
  }
}

function writeUnsaved(email: string, layout: OverviewLayout | null) {
  try {
    if (layout) window.localStorage.setItem(unsavedKey(email), JSON.stringify(layout));
    else window.localStorage.removeItem(unsavedKey(email));
  } catch {
    // noop
  }
}

export function useOverviewLayout() {
  const qc = useQueryClient();
  const key = queryKeys.system.overviewLayout;
  const { data: session } = useAuthSession();
  const email = session?.email ?? '';
  const [unsaved, setUnsaved] = useState(() => readUnsaved(email));
  const pending = useRef<OverviewLayout | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const query = useQuery({
    queryKey: key,
    queryFn: overviewApi.getLayout,
    refetchInterval: (q) => (q.state.status === 'error' ? 10_000 : false),
  });

  const mutation = useMutation({
    mutationFn: overviewApi.saveLayout,
    scope: { id: 'overview-layout' },
    onSuccess: () => {
      writeUnsaved(email, null);
      setUnsaved(null);
    },
    onError: (_error, sent) => {
      const latest = qc.getQueryData<OverviewLayout>(key) ?? sent;
      writeUnsaved(email, latest);
      setUnsaved(latest);
      toast.error('A arrumação não foi salva na conta. Ela ficou salva neste navegador.', {
        id: 'overview-layout',
      });
    },
  });

  const { mutate } = mutation;
  const flush = () => {
    window.clearTimeout(timer.current);
    if (!pending.current) return;
    mutate(pending.current);
    pending.current = null;
  };

  const apply = (layout: OverviewLayout) => {
    void qc.cancelQueries({ queryKey: key });
    qc.setQueryData(key, layout);
    setUnsaved(null);
    pending.current = layout;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => flushRef.current(), SAVE_DELAY_MS);
  };

  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => {
    const onLeave = () => flushRef.current();
    window.addEventListener('pagehide', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      onLeave();
    };
  }, []);

  const layout = unsaved ?? query.data;

  return {
    widgets: resolveWidgets(layout),
    isLoading: !layout && query.isPending,
    loadFailed: !layout && query.isError,
    isCustomized: Boolean(layout?.widgets),
    isUnsaved: unsaved !== null,
    isSaving: mutation.isPending,
    change: (widgets: OverviewWidget[]) => apply({ widgets }),
    restoreDefault: () => apply({ widgets: null }),
    flush,
    retrySave: () => unsaved && mutate(unsaved),
    reload: () => void query.refetch(),
  };
}
