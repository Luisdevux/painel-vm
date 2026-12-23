import type { K8sDependency, K8sMissingResource, K8sStartPlan, StartWorkloadBody } from '@vmcontrol/shared';

export type StartIntent =
  | { action: 'scale'; replicas: number }
  | { action: 'restart' }
  | { action: 'none' };

export const DEFAULT_DISK_GI = 2;

export const dependencyKey = (d: Pick<K8sDependency, 'kind' | 'namespace' | 'name'>) =>
  `${d.namespace}/${d.kind}/${d.name}`;
export const missingKey = (m: K8sMissingResource) => `${m.kind}/${m.namespace}/${m.name}`;

export function needsAttention(plan: K8sStartPlan, intent: StartIntent): boolean {
  if (plan.missing.length > 0) return true;
  return plan.dependencies.some((d) => d.state === 'stopped' || intent.action !== 'none');
}

export function buildStartBody(
  plan: K8sStartPlan,
  intent: StartIntent,
  skipped: ReadonlySet<string>,
  diskSizes: Readonly<Record<string, number>>,
): StartWorkloadBody {
  return {
    ...intent,
    dependencies: plan.dependencies
      .filter((d) => d.state === 'stopped' && !skipped.has(dependencyKey(d)))
      .map(({ kind, namespace, name }) => ({ kind, namespace, name })),
    disks: plan.missing
      .filter((m) => m.kind === 'pvc' && !skipped.has(missingKey(m)))
      .map((m) => ({
        namespace: m.namespace,
        name: m.name,
        sizeGi: diskSizes[missingKey(m)] ?? DEFAULT_DISK_GI,
      })),
  };
}
