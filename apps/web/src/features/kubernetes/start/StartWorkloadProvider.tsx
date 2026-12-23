import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  ApplyYamlResult,
  K8sStartPlan,
  K8sWorkload,
  K8sWorkloadRef,
  StartWorkloadBody,
} from '@vmcontrol/shared';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { ApiClientError } from '@/core/api/api-client';
import { queryKeys } from '@/core/query/query-client';
import { k8sApi } from '../api/k8s.api';
import { needsAttention, type StartIntent } from './start-plan';
import { StartPlanForm } from './StartPlanForm';
import { StartRunProgress } from './StartRunProgress';

interface StartWorkloadContextValue {
  checkDependencies: (
    workload: Pick<K8sWorkload, 'kind' | 'namespace' | 'name'>,
    intent: StartIntent,
  ) => Promise<boolean>;
  checkApplied: (applied: ApplyYamlResult['applied']) => Promise<void>;
  checking: boolean;
}

interface Question {
  target: K8sWorkloadRef;
  intent: StartIntent;
  plan: K8sStartPlan;
}

const StartWorkloadContext = createContext<StartWorkloadContextValue | null>(null);

const APPLIED_KINDS: Record<string, K8sWorkloadRef['kind']> = {
  Deployment: 'deployment',
  StatefulSet: 'statefulset',
  DaemonSet: 'daemonset',
};

const errorText = (err: unknown, fallback: string) =>
  err instanceof ApiClientError ? err.message : fallback;

export function StartWorkloadProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [checking, setChecking] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const [activeRun, setActiveRun] = useState<{ id: string; target: string } | null>(null);
  const resolverRef = useRef<((proceed: boolean) => void) | null>(null);

  const settle = useCallback((proceed: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    resolve?.(proceed);
  }, []);

  useEffect(() => () => settle(false), [settle]);

  const checkDependencies = useCallback<StartWorkloadContextValue['checkDependencies']>(
    async ({ kind, namespace, name }, intent) => {
      if (kind === 'cronjob') return true;
      const target = { kind, namespace, name };
      setChecking(true);
      let plan: K8sStartPlan;
      try {
        plan = await k8sApi.getStartPlan(target);
      } catch (err) {
        toast.warning(
          `Não foi possível conferir dependências: ${errorText(err, 'sem resposta do servidor')}`,
        );
        return true;
      } finally {
        setChecking(false);
      }
      if (!needsAttention(plan, intent)) return true;

      settle(false);
      setActiveRun(null);
      setQuestion({ target, intent, plan });
      setOpen(true);
      return new Promise<boolean>((resolve) => {
        resolverRef.current = resolve;
      });
    },
    [settle],
  );

  const checkApplied = useCallback<StartWorkloadContextValue['checkApplied']>(
    async (applied) => {
      for (const { kind, namespace, name } of applied) {
        const workloadKind = APPLIED_KINDS[kind];
        if (!workloadKind) continue;
        const target = { kind: workloadKind, namespace: namespace ?? 'default', name };
        if (!(await checkDependencies(target, { action: 'none' }))) return;
      }
    },
    [checkDependencies],
  );

  const startMutation = useMutation({
    mutationFn: ({ target, body }: { target: K8sWorkloadRef; body: StartWorkloadBody }) =>
      k8sApi.startWorkload(target, body),
    onSuccess: (run, { target }) => {
      qc.setQueryData(['k8s', 'start-run', run.id], run);
      setActiveRun({ id: run.id, target: target.name });
      settle(false);
    },
    onError: (err) => toast.error(errorText(err, 'Erro ao subir os serviços.')),
  });

  const runQuery = useQuery({
    queryKey: ['k8s', 'start-run', activeRun?.id],
    queryFn: () => k8sApi.getStartRun(activeRun!.id),
    enabled: Boolean(activeRun),
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 1_500 : false),
  });
  const run = activeRun ? runQuery.data : undefined;
  const runStatus = run?.status;

  useEffect(() => {
    if (!activeRun || !runStatus || runStatus === 'running') return;
    void qc.invalidateQueries({ queryKey: queryKeys.apps.projects });
    void qc.invalidateQueries({ queryKey: ['k8s'], predicate: (q) => q.queryKey[1] !== 'start-run' });
    if (runStatus === 'done') toast.success(`${activeRun.target} e suas dependências foram iniciados.`);
    else toast.error(`${activeRun.target}: a inicialização parou no meio.`);
  }, [activeRun, runStatus, qc]);

  const close = () => {
    setOpen(false);
    settle(false);
  };

  const value = useMemo(
    () => ({ checkDependencies, checkApplied, checking }),
    [checkDependencies, checkApplied, checking],
  );

  return (
    <StartWorkloadContext.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={(next) => !next && close()}>
        <DialogContent className="max-w-lg">
          {run ? (
            <StartRunProgress run={run} onClose={close} />
          ) : (
            question && (
              <StartPlanForm
                key={`${question.target.namespace}/${question.target.name}`}
                {...question}
                busy={startMutation.isPending}
                onStartAll={(body) => startMutation.mutate({ target: question.target, body })}
                onOnlyTarget={() => {
                  setOpen(false);
                  settle(true);
                }}
                onCancel={close}
              />
            )
          )}
        </DialogContent>
      </Dialog>
    </StartWorkloadContext.Provider>
  );
}

export function useStartWorkload(): StartWorkloadContextValue {
  const ctx = useContext(StartWorkloadContext);
  if (!ctx) throw new Error('useStartWorkload deve ser usado dentro de StartWorkloadProvider.');
  return ctx;
}
