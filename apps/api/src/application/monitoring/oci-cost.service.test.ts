import { describe, expect, it } from 'vitest';
import {
  aggregateUsageItems,
  buildAlwaysFreeQuotas,
  isAlwaysFreeComputeShape,
} from './oci-cost.service.js';

describe('oci-cost.service — agregação de custos e Guardião Always Free', () => {
  it('agrega pontos diários, serviços e SKUs preservando moeda e free tier', () => {
    const agg = aggregateUsageItems({
      defaultCurrency: 'BRL',
      dailyItems: [
        {
          service: 'Compute',
          currency: 'BRL',
          computedAmount: 0,
          timeUsageStarted: '2026-12-01T00:00:00Z',
        },
        {
          service: 'Block Storage',
          currency: 'BRL',
          computedAmount: 4.5,
          timeUsageStarted: '2026-12-01T00:00:00Z',
        },
        {
          service: 'Block Storage',
          currency: 'BRL',
          computedAmount: 5.5,
          timeUsageStarted: '2026-12-02T00:00:00Z',
        },
      ],
      skuItems: [
        {
          service: 'Compute',
          skuName: 'Compute - Standard - A1 - OCPU',
          unit: 'OCPU Per Hour',
          computedQuantity: 1200,
          computedAmount: 0,
          currency: 'BRL',
        },
        {
          service: 'Block Storage',
          skuName: 'Block Volume Storage',
          unit: 'Gigabyte Storage Capacity Per Month',
          computedQuantity: 220,
          computedAmount: 10,
          currency: 'BRL',
        },
        {
          service: 'Networking',
          skuName: 'Outbound Data Transfer - Originating in Brazil',
          unit: 'Gigabytes',
          computedQuantity: 512,
          computedAmount: 0,
          currency: 'BRL',
        },
      ],
    });

    expect(agg.currency).toBe('BRL');
    expect(agg.totalCost).toBe(10);
    expect(agg.dailyPoints).toHaveLength(2);
    expect(agg.dailyPoints[0]?.amount).toBe(4.5);
    expect(agg.dailyPoints[1]?.amount).toBe(5.5);
    expect(agg.byService[0]?.service).toBe('Block Storage');
    expect(agg.byService[0]?.sharePercent).toBe(100);
    expect(agg.bySku.find((s) => s.service === 'Compute')?.isAlwaysFree).toBe(true);
    expect(agg.bySku.find((s) => s.service === 'Block Storage')?.isAlwaysFree).toBe(false);

    const quotas = buildAlwaysFreeQuotas(agg.bySku, {
      instances: [
        {
          id: 'inst-1',
          displayName: 'vm-luis',
          shape: 'VM.Standard.A1.Flex',
          lifecycleState: 'RUNNING',
          ocpus: 4,
          memoryInGBs: 24,
          availabilityDomain: 'AD-1',
          isAlwaysFreeShape: true,
        },
      ],
      volumes: [
        {
          id: 'vol-1',
          displayName: 'boot',
          kind: 'boot',
          sizeInGBs: 220,
          lifecycleState: 'AVAILABLE',
          vpusPerGB: 10,
        },
      ],
      publicIps: [],
      totalStorageGb: 220,
      totalAmpereOcpus: 4,
      totalAmpereMemoryGb: 24,
      warnings: [],
      permissionWarning: null,
    });

    expect(quotas.find((q) => q.id === 'ampere_ocpu')?.status).toBe('ok');
    expect(quotas.find((q) => q.id === 'block_storage')?.status).toBe('exceeded');
    expect(quotas.find((q) => q.id === 'outbound_egress')?.used).toBe(0.5);
  });

  it('identifica shapes Always Free corretamente', () => {
    expect(isAlwaysFreeComputeShape('VM.Standard.A1.Flex')).toBe(true);
    expect(isAlwaysFreeComputeShape('VM.Standard.E2.1.Micro')).toBe(true);
    expect(isAlwaysFreeComputeShape('VM.Standard.E4.Flex')).toBe(false);
  });
});
