import { describe, expect, it } from 'vitest';
import { buildStartBody, DEFAULT_DISK_GI, dependencyKey, missingKey, needsAttention } from './start-plan';

describe('start-plan', () => {
  const plan = {
    dependencies: [
      {
        kind: 'statefulset' as const,
        namespace: 'app',
        name: 'postgres',
        state: 'stopped' as const,
        desiredReplicas: 0,
        readyReplicas: 0,
        foundIn: ['DATABASE_URL'],
        requiredBy: 'api',
      },
    ],
    missing: [{ kind: 'pvc' as const, namespace: 'app', name: 'pg-data', requiredBy: 'postgres' }],
  };

  it('detecta quando precisa interromper o usuário', () => {
    expect(needsAttention(plan, { action: 'scale', replicas: 1 })).toBe(true);
    expect(needsAttention({ dependencies: [], missing: [] }, { action: 'restart' })).toBe(false);
  });

  it('monta payload respeitando itens pulados e tamanhos de disco', () => {
    const body = buildStartBody(plan, { action: 'scale', replicas: 1 }, new Set(), {
      [missingKey(plan.missing[0]!)]: 5,
    });
    expect(body.dependencies).toHaveLength(1);
    expect(body.disks).toEqual([{ namespace: 'app', name: 'pg-data', sizeGi: 5 }]);

    const skipped = buildStartBody(
      plan,
      { action: 'none' },
      new Set([dependencyKey(plan.dependencies[0]!)]),
      {},
    );
    expect(skipped.dependencies).toHaveLength(0);
    expect(skipped.disks[0]?.sizeGi).toBe(DEFAULT_DISK_GI);
  });
});
