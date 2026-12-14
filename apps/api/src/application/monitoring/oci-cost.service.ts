import type {
  OciAlwaysFreeQuota,
  OciBudgetSummary,
  OciComputeInstanceItem,
  OciConfigPublic,
  OciCostOverview,
  OciCostRange,
  OciDailyCostPoint,
  OciGeneratedKeypair,
  OciPublicIpItem,
  OciQuickSummary,
  OciResourcesInventory,
  OciServiceBreakdown,
  OciSkuBreakdown,
  OciTestConnectionResult,
  OciVolumeItem,
  SaveOciConfigBody,
} from '@vmcontrol/shared';
import { ValidationError } from '../../domain/errors/app-error.js';
import {
  computeOciKeyFingerprint,
  generateOciRsaKeypair,
  OciRestClient,
  type OciCredentials,
} from '../../infrastructure/oci/oci-signer.client.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';

const VAULT_OCI_CONFIG_KEY = 'oci.config.v1';
const VAULT_OCI_PENDING_KEY = 'oci.pending_key.v1';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutos para respeitar rate-limits da OCI Usage API

// Limites oficiais Oracle Cloud Always Free (também aplicáveis em conta Pay as You Go)
export const OCI_ALWAYS_FREE_LIMITS = {
  AMPERE_OCPU_HOURS_MONTH: 3_000,
  AMPERE_GB_HOURS_MONTH: 18_000,
  AMPERE_MAX_OCPUS: 4,
  AMPERE_MAX_RAM_GB: 24,
  BLOCK_STORAGE_GB: 200,
  OUTBOUND_EGRESS_TB: 10,
  OBJECT_STORAGE_GB: 10,
} as const;

interface StoredOciConfig {
  tenancyOcid: string;
  userOcid: string;
  fingerprint: string;
  region: string;
  compartmentOcid: string;
  tenancyName: string;
  currencyHint: string;
  privateKeyPem: string;
  updatedAt: string;
}

interface StoredPendingKey {
  publicKeyPem: string;
  privateKeyPem: string;
  fingerprint: string;
  generatedAt: string;
}

export interface RawOciUsageItem {
  service?: string;
  skuName?: string;
  skuPartNumber?: string;
  unit?: string;
  currency?: string;
  computedAmount?: number | null;
  computedQuantity?: number | null;
  timeUsageStarted?: string;
  timeUsageEnded?: string;
}

interface RawOciUsageResponse {
  items?: RawOciUsageItem[];
}

interface RawOciTenancy {
  id?: string;
  name?: string;
  homeRegionKey?: string;
}

interface RawOciBudget {
  id?: string;
  displayName?: string;
  amount?: number;
  actualSpend?: number | null;
  forecastedSpend?: number | null;
  resetPeriod?: string;
  targetType?: string;
  alertRuleCount?: number;
  timeSpendComputed?: string | null;
}

interface RawOciInstance {
  id?: string;
  displayName?: string;
  shape?: string;
  lifecycleState?: string;
  availabilityDomain?: string;
  shapeConfig?: {
    ocpus?: number;
    memoryInGBs?: number;
  };
}

interface RawOciVolume {
  id?: string;
  displayName?: string;
  sizeInGBs?: number;
  lifecycleState?: string;
  vpusPerGB?: number;
}

interface RawOciPublicIp {
  id?: string;
  displayName?: string;
  ipAddress?: string;
  lifetime?: string;
  lifecycleState?: string;
  assignedEntityId?: string | null;
}

export function toUtcMidnightIso(d: Date): string {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0)).toISOString();
}

export function getMonthBoundariesUtc(now = new Date()): {
  currentMonthStart: string;
  tomorrowMidnight: string;
  previousMonthStart: string;
  elapsedDays: number;
  daysInMonth: number;
} {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const currentMonthStart = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0)).toISOString();
  const previousMonthStart = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0)).toISOString();
  const tomorrowMidnight = new Date(Date.UTC(y, m, now.getUTCDate() + 1, 0, 0, 0, 0)).toISOString();
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const elapsedDays = Math.max(1, now.getUTCDate());
  return { currentMonthStart, tomorrowMidnight, previousMonthStart, elapsedDays, daysInMonth };
}

function roundMoney(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

function roundMetric(n: number, decimals = 2): number {
  const f = Math.pow(10, decimals);
  return Math.round((Number.isFinite(n) ? n : 0) * f) / f;
}

function classifyQuotaStatus(percent: number): 'ok' | 'warning' | 'exceeded' {
  if (percent > 100) return 'exceeded';
  if (percent >= 80) return 'warning';
  return 'ok';
}

export function isAlwaysFreeComputeShape(shape: string): boolean {
  const s = shape.trim();
  return s === 'VM.Standard.A1.Flex' || s === 'VM.Standard.E2.1.Micro';
}

/**
 * Agrega itens brutos da OCI Usage API em séries diárias, breakdown por serviço e SKUs.
 */
export function aggregateUsageItems(params: {
  dailyItems: RawOciUsageItem[];
  skuItems: RawOciUsageItem[];
  defaultCurrency: string;
}): {
  currency: string;
  dailyPoints: OciDailyCostPoint[];
  byService: OciServiceBreakdown[];
  bySku: OciSkuBreakdown[];
  totalCost: number;
} {
  let currency = params.defaultCurrency || 'BRL';
  const dayMap = new Map<string, { amount: number; byService: Record<string, number> }>();
  const serviceMap = new Map<string, number>();

  for (const item of params.dailyItems) {
    if (item.currency && item.currency.trim()) {
      currency = item.currency.trim().toUpperCase();
    }
    const amt = typeof item.computedAmount === 'number' && Number.isFinite(item.computedAmount)
      ? item.computedAmount
      : 0;
    const service = item.service?.trim() || 'Outros';
    const dayKey = item.timeUsageStarted ? item.timeUsageStarted.slice(0, 10) : null;

    if (dayKey) {
      const bucket = dayMap.get(dayKey) ?? { amount: 0, byService: {} };
      bucket.amount += amt;
      bucket.byService[service] = (bucket.byService[service] ?? 0) + amt;
      dayMap.set(dayKey, bucket);
    }
    serviceMap.set(service, (serviceMap.get(service) ?? 0) + amt);
  }

  const dailyPoints: OciDailyCostPoint[] = Array.from(dayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, val]) => {
      const roundedByService: Record<string, number> = {};
      for (const [k, v] of Object.entries(val.byService)) {
        roundedByService[k] = roundMoney(v);
      }
      return {
        date,
        amount: roundMoney(val.amount),
        byService: roundedByService,
      };
    });

  const totalRaw = Array.from(serviceMap.values()).reduce((acc, v) => acc + v, 0);
  const totalCost = roundMoney(totalRaw);

  const byService: OciServiceBreakdown[] = Array.from(serviceMap.entries())
    .map(([service, amount]) => ({
      service,
      amount: roundMoney(amount),
      sharePercent: totalRaw > 0 ? roundMetric((amount / totalRaw) * 100, 1) : 0,
    }))
    .sort((a, b) => b.amount - a.amount || a.service.localeCompare(b.service));

  const skuMap = new Map<
    string,
    {
      service: string;
      skuName: string;
      skuPartNumber: string | null;
      quantityRaw: number;
      unit: string;
      amountRaw: number;
    }
  >();
  for (const item of params.skuItems) {
    if (item.currency && item.currency.trim()) {
      currency = item.currency.trim().toUpperCase();
    }
    const service = item.service?.trim() || 'Outros';
    const skuName = item.skuName?.trim() || service;
    const unit = item.unit?.trim() || 'unidades';
    const key = `${service}::${skuName}::${unit}`;
    const amt = typeof item.computedAmount === 'number' && Number.isFinite(item.computedAmount)
      ? item.computedAmount
      : 0;
    const qty = typeof item.computedQuantity === 'number' && Number.isFinite(item.computedQuantity)
      ? item.computedQuantity
      : 0;

    const existing = skuMap.get(key);
    if (existing) {
      existing.amountRaw += amt;
      existing.quantityRaw += qty;
    } else {
      skuMap.set(key, {
        service,
        skuName,
        skuPartNumber: item.skuPartNumber?.trim() || null,
        quantityRaw: qty,
        unit,
        amountRaw: amt,
      });
    }
  }

  const bySku: OciSkuBreakdown[] = Array.from(skuMap.values())
    .map((s) => {
      const amount = roundMoney(s.amountRaw);
      return {
        service: s.service,
        skuName: s.skuName,
        skuPartNumber: s.skuPartNumber,
        quantity: roundMetric(s.quantityRaw, 3),
        unit: s.unit,
        amount,
        isAlwaysFree: s.amountRaw <= 0,
      };
    })
    .sort(
      (a, b) => b.amount - a.amount || b.quantity - a.quantity || a.skuName.localeCompare(b.skuName),
    );

  return { currency, dailyPoints, byService, bySku, totalCost };
}

/**
 * Calcula os medidores do Guardião Always Free combinando consumo Usage API e inventário IaaS.
 */
export function buildAlwaysFreeQuotas(
  skuItems: OciSkuBreakdown[],
  resources: OciResourcesInventory,
): OciAlwaysFreeQuota[] {
  let ampereOcpuHours = 0;
  let ampereGbHours = 0;
  let blockStorageGbUsage = 0;
  let outboundEgressGb = 0;
  let objectStorageGb = 0;

  for (const sku of skuItems) {
    const name = `${sku.service} ${sku.skuName}`.toLowerCase();
    const unit = sku.unit.toLowerCase();
    const isAmpereA1 = /\ba1\b/.test(name);

    if (isAmpereA1 && (name.includes('ocpu') || unit.includes('ocpu'))) {
      ampereOcpuHours += sku.quantity;
    } else if (isAmpereA1 && (name.includes('memory') || unit.includes('gigabyte'))) {
      ampereGbHours += sku.quantity;
    } else if (name.includes('outbound data transfer')) {
      if (unit.includes('terabyte') || unit === 'tb') outboundEgressGb += sku.quantity * 1024;
      else if (unit.includes('megabyte') || unit === 'mb') outboundEgressGb += sku.quantity / 1024;
      else outboundEgressGb += sku.quantity;
    } else if (name.includes('block volume') && name.includes('storage') && !name.includes('performance')) {
      blockStorageGbUsage += sku.quantity;
    } else if (
      name.includes('object storage') &&
      !name.includes('request') &&
      !name.includes('retrieval') &&
      !name.includes('archive') &&
      (unit.includes('gb') || unit.includes('gigabyte') || unit.includes('tb') || unit.includes('terabyte'))
    ) {
      if (unit.includes('terabyte') || unit === 'tb') objectStorageGb += sku.quantity * 1024;
      else objectStorageGb += sku.quantity;
    }
  }

  const ocpuUsed = ampereOcpuHours > 0 ? roundMetric(ampereOcpuHours, 1) : resources.totalAmpereOcpus;
  const ocpuLimit =
    ampereOcpuHours > 0
      ? OCI_ALWAYS_FREE_LIMITS.AMPERE_OCPU_HOURS_MONTH
      : OCI_ALWAYS_FREE_LIMITS.AMPERE_MAX_OCPUS;
  const ocpuUnit = ampereOcpuHours > 0 ? 'OCPU-h' : 'OCPUs';
  const ocpuPct = roundMetric((ocpuUsed / ocpuLimit) * 100, 1);

  const ramUsed = ampereGbHours > 0 ? roundMetric(ampereGbHours, 1) : resources.totalAmpereMemoryGb;
  const ramLimit =
    ampereGbHours > 0
      ? OCI_ALWAYS_FREE_LIMITS.AMPERE_GB_HOURS_MONTH
      : OCI_ALWAYS_FREE_LIMITS.AMPERE_MAX_RAM_GB;
  const ramUnit = ampereGbHours > 0 ? 'GB-h' : 'GB RAM';
  const ramPct = roundMetric((ramUsed / ramLimit) * 100, 1);

  const storageUsed =
    resources.totalStorageGb > 0 ? roundMetric(resources.totalStorageGb, 1) : roundMetric(blockStorageGbUsage, 1);
  const storagePct = roundMetric((storageUsed / OCI_ALWAYS_FREE_LIMITS.BLOCK_STORAGE_GB) * 100, 1);

  const egressTb = roundMetric(outboundEgressGb / 1024, 3);
  const egressPct = roundMetric((egressTb / OCI_ALWAYS_FREE_LIMITS.OUTBOUND_EGRESS_TB) * 100, 1);

  const objGb = roundMetric(objectStorageGb, 2);
  const objPct = roundMetric((objGb / OCI_ALWAYS_FREE_LIMITS.OBJECT_STORAGE_GB) * 100, 1);

  return [
    {
      id: 'ampere_ocpu',
      label: 'Ampere A1 Compute (OCPU)',
      unit: ocpuUnit,
      used: ocpuUsed,
      limit: ocpuLimit,
      percent: ocpuPct,
      status: classifyQuotaStatus(ocpuPct),
      detail:
        resources.totalAmpereOcpus > 0
          ? `${resources.totalAmpereOcpus} OCPU(s) provisionadas (franquia: 4 OCPUs / 3.000 OCPU-h mês)`
          : 'Franquia mensal Always Free: até 4 OCPUs (3.000 OCPU-horas/mês)',
    },
    {
      id: 'ampere_ram',
      label: 'Ampere A1 Memória (RAM)',
      unit: ramUnit,
      used: ramUsed,
      limit: ramLimit,
      percent: ramPct,
      status: classifyQuotaStatus(ramPct),
      detail:
        resources.totalAmpereMemoryGb > 0
          ? `${resources.totalAmpereMemoryGb} GB RAM provisionados (franquia: 24 GB / 18.000 GB-h mês)`
          : 'Franquia mensal Always Free: até 24 GB RAM (18.000 GB-horas/mês)',
    },
    {
      id: 'block_storage',
      label: 'Boot + Block Volumes',
      unit: 'GB',
      used: storageUsed,
      limit: OCI_ALWAYS_FREE_LIMITS.BLOCK_STORAGE_GB,
      percent: storagePct,
      status: classifyQuotaStatus(storagePct),
      detail: `${resources.volumes.length} volume(s) detectado(s) · Franquia gratuita: 200 GB (10 VPUs/GB)`,
    },
    {
      id: 'outbound_egress',
      label: 'Tráfego de Saída (Egress)',
      unit: 'TB',
      used: egressTb,
      limit: OCI_ALWAYS_FREE_LIMITS.OUTBOUND_EGRESS_TB,
      percent: egressPct,
      status: classifyQuotaStatus(egressPct),
      detail: `${roundMetric(outboundEgressGb, 1)} GB transferidos no mês (franquia: 10 TB/mês)`,
    },
    {
      id: 'object_storage',
      label: 'Object Storage',
      unit: 'GB',
      used: objGb,
      limit: OCI_ALWAYS_FREE_LIMITS.OBJECT_STORAGE_GB,
      percent: objPct,
      status: classifyQuotaStatus(objPct),
      detail: 'Franquia gratuita: 10 GB Standard + 10 GB Archive',
    },
  ];
}

function emptyResources(permissionWarning: string | null = null): OciResourcesInventory {
  return {
    instances: [],
    volumes: [],
    publicIps: [],
    totalStorageGb: 0,
    totalAmpereOcpus: 0,
    totalAmpereMemoryGb: 0,
    warnings: [],
    permissionWarning,
  };
}

export class OciCostService {
  private overviewCache = new Map<OciCostRange, { data: OciCostOverview; expiresAt: number }>();
  private inFlightByRange = new Map<OciCostRange, Promise<OciCostOverview>>();
  private configGeneration = 0;

  constructor(private readonly vault: EncryptedSettingsService) {}

  private async loadStoredConfig(): Promise<StoredOciConfig | null> {
    return this.vault.getSecret<StoredOciConfig | null>(VAULT_OCI_CONFIG_KEY, null);
  }

  private async loadPendingKey(): Promise<StoredPendingKey | null> {
    return this.vault.getSecret<StoredPendingKey | null>(VAULT_OCI_PENDING_KEY, null);
  }

  clearCache(): void {
    this.configGeneration += 1;
    this.overviewCache.clear();
    this.inFlightByRange.clear();
  }

  async getPublicConfig(): Promise<OciConfigPublic> {
    const [cfg, pending] = await Promise.all([this.loadStoredConfig(), this.loadPendingKey()]);
    if (!cfg) {
      return {
        configured: false,
        tenancyOcid: '',
        userOcid: '',
        fingerprint: pending?.fingerprint ?? '',
        region: 'sa-saopaulo-1',
        compartmentOcid: '',
        tenancyName: '',
        currencyHint: 'BRL',
        hasPrivateKey: false,
        keyPreview: '',
        hasPendingKeypair: Boolean(pending),
        pendingKeyFingerprint: pending?.fingerprint ?? null,
        updatedAt: null,
      };
    }

    return {
      configured: true,
      tenancyOcid: cfg.tenancyOcid,
      userOcid: cfg.userOcid,
      fingerprint: cfg.fingerprint,
      region: cfg.region,
      compartmentOcid: cfg.compartmentOcid,
      tenancyName: cfg.tenancyName,
      currencyHint: cfg.currencyHint || 'BRL',
      hasPrivateKey: Boolean(cfg.privateKeyPem),
      keyPreview: cfg.fingerprint ? `RSA-2048 (${cfg.fingerprint.slice(0, 11)}…${cfg.fingerprint.slice(-5)})` : 'RSA configurada',
      hasPendingKeypair: Boolean(pending),
      pendingKeyFingerprint: pending?.fingerprint ?? null,
      updatedAt: cfg.updatedAt,
    };
  }

  async generateKeypair(): Promise<OciGeneratedKeypair> {
    const kp = generateOciRsaKeypair();
    const generatedAt = new Date().toISOString();
    const stored: StoredPendingKey = {
      publicKeyPem: kp.publicKeyPem,
      privateKeyPem: kp.privateKeyPem,
      fingerprint: kp.fingerprint,
      generatedAt,
    };
    await this.vault.setSecret(VAULT_OCI_PENDING_KEY, stored);
    return {
      publicKeyPem: kp.publicKeyPem,
      fingerprint: kp.fingerprint,
      generatedAt,
    };
  }

  async saveConfig(body: SaveOciConfigBody): Promise<OciConfigPublic> {
    const [existing, pending] = await Promise.all([this.loadStoredConfig(), this.loadPendingKey()]);
    let privateKeyPem = '';

    if (body.privateKeyPem && body.privateKeyPem.trim().length > 0) {
      privateKeyPem = body.privateKeyPem.trim();
    } else if (body.usePendingKey && pending?.privateKeyPem) {
      privateKeyPem = pending.privateKeyPem;
    } else if (existing?.privateKeyPem) {
      privateKeyPem = existing.privateKeyPem;
    } else if (pending?.privateKeyPem) {
      privateKeyPem = pending.privateKeyPem;
    }

    if (!privateKeyPem) {
      throw new ValidationError(
        'Gere uma chave RSA no painel ou cole sua chave privada PEM antes de salvar.',
      );
    }

    const derivedFingerprint = computeOciKeyFingerprint(privateKeyPem);
    const providedFingerprint = body.fingerprint?.trim().toLowerCase() || '';
    if (providedFingerprint && providedFingerprint !== derivedFingerprint) {
      throw new ValidationError(
        `O fingerprint informado (${providedFingerprint}) não corresponde à chave privada fornecida (${derivedFingerprint}).`,
      );
    }

    const next: StoredOciConfig = {
      tenancyOcid: body.tenancyOcid.trim(),
      userOcid: body.userOcid.trim(),
      fingerprint: derivedFingerprint,
      region: body.region.trim().toLowerCase(),
      compartmentOcid: body.compartmentOcid?.trim() || body.tenancyOcid.trim(),
      tenancyName: existing?.tenancyName ?? '',
      currencyHint: body.currencyHint?.trim().toUpperCase() || existing?.currencyHint || 'BRL',
      privateKeyPem,
      updatedAt: new Date().toISOString(),
    };

    // Valida formato e assinabilidade antes de persistir
    new OciRestClient(this.toCredentials(next));

    await this.vault.setSecret(VAULT_OCI_CONFIG_KEY, next);
    if (pending && pending.privateKeyPem === privateKeyPem) {
      await this.vault.deleteSecret(VAULT_OCI_PENDING_KEY);
    }
    this.clearCache();
    return this.getPublicConfig();
  }

  async deleteConfig(): Promise<{ ok: boolean }> {
    await Promise.all([
      this.vault.deleteSecret(VAULT_OCI_CONFIG_KEY),
      this.vault.deleteSecret(VAULT_OCI_PENDING_KEY),
    ]);
    this.clearCache();
    return { ok: true };
  }

  private toCredentials(cfg: StoredOciConfig): OciCredentials {
    return {
      tenancyOcid: cfg.tenancyOcid,
      userOcid: cfg.userOcid,
      fingerprint: cfg.fingerprint,
      region: cfg.region,
      privateKeyPem: cfg.privateKeyPem,
    };
  }

  async testConnection(): Promise<OciTestConnectionResult> {
    const cfg = await this.loadStoredConfig();
    if (!cfg) {
      throw new ValidationError('Configure as credenciais da Oracle Cloud antes de testar a conexão.');
    }

    const client = new OciRestClient(this.toCredentials(cfg));
    const startedAt = Date.now();

    const tenancy = await client.request<RawOciTenancy>({
      host: `identity.${cfg.region}.oraclecloud.com`,
      pathWithQuery: `/20160918/tenancies/${encodeURIComponent(cfg.tenancyOcid)}`,
      method: 'GET',
      timeoutMs: 12_000,
    });

    // Atualiza tenancyName se descoberto
    if (tenancy.name && tenancy.name !== cfg.tenancyName) {
      await this.vault.setSecret(VAULT_OCI_CONFIG_KEY, {
        ...cfg,
        tenancyName: tenancy.name,
      });
    }

    // Testa também a Usage API com janela curta (2 dias) para confirmar permissão de custos
    let usageApiReachable = false;
    let usageApiError: string | null = null;
    let currency: string | null = null;

    try {
      const now = new Date();
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 2, 0, 0, 0));
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
      const usageRes = await client.request<RawOciUsageResponse>({
        host: `usageapi.${cfg.region}.oci.oraclecloud.com`,
        pathWithQuery: '/20200107/usage',
        method: 'POST',
        body: {
          tenantId: cfg.tenancyOcid,
          timeUsageStarted: start.toISOString(),
          timeUsageEnded: end.toISOString(),
          granularity: 'DAILY',
          queryType: 'COST',
          groupBy: ['service'],
        },
        timeoutMs: 15_000,
      });
      usageApiReachable = true;
      currency = usageRes.items?.find((i) => i.currency)?.currency ?? cfg.currencyHint ?? 'BRL';
    } catch (err) {
      usageApiError = err instanceof Error ? err.message : 'Sem permissão na Usage API.';
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    this.clearCache();

    return {
      ok: true,
      tenancyName: tenancy.name ?? null,
      homeRegionKey: tenancy.homeRegionKey ?? null,
      usageApiReachable,
      usageApiError,
      currency,
      latencyMs,
      message: usageApiReachable
        ? `Conectado à tenancy "${tenancy.name ?? 'OCI'}" e Usage API operacional (${latencyMs} ms)!`
        : `Tenancy "${tenancy.name ?? 'OCI'}" autenticada, mas a Usage API retornou aviso de conexão ou permissão IAM.`,
    };
  }

  private async fetchResourcesInventory(
    client: OciRestClient,
    cfg: StoredOciConfig,
  ): Promise<OciResourcesInventory> {
    const compartmentId = encodeURIComponent(cfg.compartmentOcid || cfg.tenancyOcid);
    const iaasHost = `iaas.${cfg.region}.oraclecloud.com`;

    try {
      const [instancesRaw, bootVolsRaw, blockVolsRaw, publicIpsRaw] = await Promise.all([
        client.request<RawOciInstance[]>({
          host: iaasHost,
          pathWithQuery: `/20160918/instances?compartmentId=${compartmentId}`,
          method: 'GET',
          timeoutMs: 12_000,
        }),
        client.request<RawOciVolume[]>({
          host: iaasHost,
          pathWithQuery: `/20160918/bootVolumes?compartmentId=${compartmentId}`,
          method: 'GET',
          timeoutMs: 12_000,
        }).catch(() => [] as RawOciVolume[]),
        client.request<RawOciVolume[]>({
          host: iaasHost,
          pathWithQuery: `/20160918/volumes?compartmentId=${compartmentId}`,
          method: 'GET',
          timeoutMs: 12_000,
        }).catch(() => [] as RawOciVolume[]),
        client.request<RawOciPublicIp[]>({
          host: iaasHost,
          pathWithQuery: `/20160918/publicIps?scope=REGION&compartmentId=${compartmentId}`,
          method: 'GET',
          timeoutMs: 12_000,
        }).catch(() => [] as RawOciPublicIp[]),
      ]);

      const instances: OciComputeInstanceItem[] = (Array.isArray(instancesRaw) ? instancesRaw : [])
        .filter((i) => i.lifecycleState !== 'TERMINATED')
        .map((i) => ({
          id: i.id ?? '',
          displayName: i.displayName ?? 'instancia',
          shape: i.shape ?? 'unknown',
          lifecycleState: i.lifecycleState ?? 'UNKNOWN',
          ocpus: typeof i.shapeConfig?.ocpus === 'number' ? i.shapeConfig.ocpus : null,
          memoryInGBs: typeof i.shapeConfig?.memoryInGBs === 'number' ? i.shapeConfig.memoryInGBs : null,
          availabilityDomain: i.availabilityDomain ?? '',
          isAlwaysFreeShape: isAlwaysFreeComputeShape(i.shape ?? ''),
        }));

      const mapVol = (v: RawOciVolume, kind: 'boot' | 'block'): OciVolumeItem => ({
        id: v.id ?? '',
        displayName: v.displayName ?? `${kind}-volume`,
        kind,
        sizeInGBs: typeof v.sizeInGBs === 'number' ? v.sizeInGBs : 0,
        lifecycleState: v.lifecycleState ?? 'UNKNOWN',
        vpusPerGB: typeof v.vpusPerGB === 'number' ? v.vpusPerGB : null,
      });

      const volumes: OciVolumeItem[] = [
        ...(Array.isArray(bootVolsRaw) ? bootVolsRaw : [])
          .filter((v) => v.lifecycleState !== 'TERMINATED')
          .map((v) => mapVol(v, 'boot')),
        ...(Array.isArray(blockVolsRaw) ? blockVolsRaw : [])
          .filter((v) => v.lifecycleState !== 'TERMINATED')
          .map((v) => mapVol(v, 'block')),
      ];

      const publicIps: OciPublicIpItem[] = (Array.isArray(publicIpsRaw) ? publicIpsRaw : []).map((ip) => ({
        id: ip.id ?? '',
        displayName: ip.displayName ?? ip.ipAddress ?? 'public-ip',
        ipAddress: ip.ipAddress ?? '',
        lifetime: ip.lifetime ?? 'RESERVED',
        lifecycleState: ip.lifecycleState ?? 'UNKNOWN',
        assigned: Boolean(ip.assignedEntityId) || ip.lifecycleState === 'ASSIGNED',
      }));

      const totalStorageGb = volumes.reduce((s, v) => s + v.sizeInGBs, 0);
      const totalAmpereOcpus = instances
        .filter((i) => i.shape === 'VM.Standard.A1.Flex')
        .reduce((s, i) => s + (i.ocpus ?? 0), 0);
      const totalAmpereMemoryGb = instances
        .filter((i) => i.shape === 'VM.Standard.A1.Flex')
        .reduce((s, i) => s + (i.memoryInGBs ?? 0), 0);

      const warnings: string[] = [];
      const paidShapes = instances.filter((i) => !i.isAlwaysFreeShape);
      if (paidShapes.length > 0) {
        warnings.push(
          `Instância(s) fora do shape Always Free detectada(s): ${paidShapes.map((i) => `${i.displayName} (${i.shape})`).join(', ')}.`,
        );
      }
      if (totalAmpereOcpus > OCI_ALWAYS_FREE_LIMITS.AMPERE_MAX_OCPUS) {
        warnings.push(
          `Total de ${totalAmpereOcpus} OCPUs Ampere A1 excede a franquia Always Free de 4 OCPUs.`,
        );
      }
      if (totalAmpereMemoryGb > OCI_ALWAYS_FREE_LIMITS.AMPERE_MAX_RAM_GB) {
        warnings.push(
          `Total de ${totalAmpereMemoryGb} GB RAM Ampere A1 excede a franquia Always Free de 24 GB.`,
        );
      }
      if (totalStorageGb > OCI_ALWAYS_FREE_LIMITS.BLOCK_STORAGE_GB) {
        warnings.push(
          `Armazenamento total (${totalStorageGb} GB em Boot/Block Volumes) excede os 200 GB gratuitos do Always Free.`,
        );
      }
      const highVpuVols = volumes.filter((v) => v.vpusPerGB !== null && v.vpusPerGB > 10);
      if (highVpuVols.length > 0) {
        warnings.push(
          `Volume(s) com >10 VPUs/GB podem gerar cobrança de Performance Units no PAYG: ${highVpuVols.map((v) => `${v.displayName} (${v.vpusPerGB} VPUs/GB)`).join(', ')}.`,
        );
      }
      const idleIps = publicIps.filter((ip) => !ip.assigned);
      if (idleIps.length > 0) {
        warnings.push(
          `IP(s) Público(s) Reservado(s) sem instância vinculada: ${idleIps.map((ip) => ip.ipAddress || ip.displayName).join(', ')}.`,
        );
      }

      return {
        instances,
        volumes,
        publicIps,
        totalStorageGb,
        totalAmpereOcpus,
        totalAmpereMemoryGb,
        warnings,
        permissionWarning: null,
      };
    } catch (err) {
      return emptyResources(
        err instanceof Error
          ? `Inventário de recursos indisponível (adicione "read instance-family, read volume-family, read virtual-network-family"): ${err.message}`
          : 'Sem permissão IAM para listar recursos da tenancy.',
      );
    }
  }

  async getCostOverview(
    range: OciCostRange = 'mtd',
    opts?: { forceRefresh?: boolean },
  ): Promise<OciCostOverview> {
    const cfg = await this.loadStoredConfig();
    if (!cfg) {
      return {
        configured: false,
        region: 'sa-saopaulo-1',
        tenancyName: null,
        currency: 'BRL',
        range,
        currentMonthCost: 0,
        previousMonthCost: 0,
        monthDeltaPercent: null,
        projectedMonthCost: 0,
        dailyAverageCost: 0,
        rangeTotalCost: 0,
        isAlwaysFreeZero: true,
        dailyPoints: [],
        byService: [],
        bySku: [],
        alwaysFreeQuotas: [],
        budgets: [],
        budgetsWarning: null,
        resources: emptyResources(),
        fetchedAt: new Date().toISOString(),
        cached: false,
        error: null,
      };
    }

    const cached = this.overviewCache.get(range);
    if (!opts?.forceRefresh && cached && cached.expiresAt > Date.now()) {
      return { ...cached.data, cached: true };
    }

    const existingInFlight = this.inFlightByRange.get(range);
    if (existingInFlight) {
      return existingInFlight;
    }

    const gen = this.configGeneration;
    const task = this.fetchCostOverviewUncached(cfg, range, gen).finally(() => {
      if (this.inFlightByRange.get(range) === task) {
        this.inFlightByRange.delete(range);
      }
    });
    this.inFlightByRange.set(range, task);
    return task;
  }

  private async fetchUsagePaginated(
    client: OciRestClient,
    usageHost: string,
    body: Record<string, unknown>,
    maxPages = 5,
  ): Promise<RawOciUsageResponse> {
    const items: RawOciUsageItem[] = [];
    let pageToken: string | null = null;
    for (let page = 0; page < maxPages; page++) {
      const pathWithQuery: string = pageToken
        ? `/20200107/usage?page=${encodeURIComponent(pageToken)}`
        : '/20200107/usage';
      const result: { data: RawOciUsageResponse; nextPage: string | null } =
        await client.requestWithMeta<RawOciUsageResponse>({
          host: usageHost,
          pathWithQuery,
          method: 'POST',
          body,
          timeoutMs: 20_000,
        });
      const { data, nextPage } = result;
      if (Array.isArray(data.items)) {
        items.push(...data.items);
      }
      if (!nextPage) break;
      pageToken = nextPage;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return { items };
  }

  private async fetchCostOverviewUncached(
    cfg: StoredOciConfig,
    range: OciCostRange,
    gen: number,
  ): Promise<OciCostOverview> {
    const client = new OciRestClient(this.toCredentials(cfg));
    const usageHost = `usageapi.${cfg.region}.oci.oraclecloud.com`;
    const budgetHost = `usage.${cfg.region}.oci.oraclecloud.com`;
    const now = new Date();
    const { currentMonthStart, tomorrowMidnight, previousMonthStart, elapsedDays, daysInMonth } =
      getMonthBoundariesUtc(now);

    const rangeStart =
      range === 'mtd'
        ? currentMonthStart
        : toUtcMidnightIso(
            new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (range === '90d' ? 89 : 29))),
          );

    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    let subCallDegraded = false;

    // A OCI Usage API aplica rate-limit restrito por rajada (~2 req/s por usuário).
    // Executamos as consultas ao usageapi sequencialmente com breve espaçamento e paginação opc-next-page,
    // enquanto Budgets, IaaS Inventory e Identity rodam em paralelo em outros hosts OCI.
    const fetchUsageSequence = async (): Promise<{
      mtdDailyRes: RawOciUsageResponse;
      mtdSkuRes: RawOciUsageResponse;
      prevMonthRes: RawOciUsageResponse;
      rangeDailyRes: RawOciUsageResponse | null;
    }> => {
      const mtdDailyRes = await this.fetchUsagePaginated(client, usageHost, {
        tenantId: cfg.tenancyOcid,
        timeUsageStarted: currentMonthStart,
        timeUsageEnded: tomorrowMidnight,
        granularity: 'DAILY',
        queryType: 'COST',
        groupBy: ['service'],
      });

      await pause(300);

      const mtdSkuRes = await this.fetchUsagePaginated(client, usageHost, {
        tenantId: cfg.tenancyOcid,
        timeUsageStarted: currentMonthStart,
        timeUsageEnded: tomorrowMidnight,
        granularity: 'MONTHLY',
        queryType: 'COST',
        groupBy: ['service', 'skuName', 'unit'],
      }).catch(() => {
        subCallDegraded = true;
        return { items: [] as RawOciUsageItem[] };
      });

      await pause(300);

      const prevMonthRes = await this.fetchUsagePaginated(client, usageHost, {
        tenantId: cfg.tenancyOcid,
        timeUsageStarted: previousMonthStart,
        timeUsageEnded: currentMonthStart,
        granularity: 'MONTHLY',
        queryType: 'COST',
        groupBy: ['service'],
      }).catch(() => {
        subCallDegraded = true;
        return { items: [] as RawOciUsageItem[] };
      });

      let rangeDailyRes: RawOciUsageResponse | null = null;
      if (range !== 'mtd') {
        await pause(300);
        rangeDailyRes = await this.fetchUsagePaginated(client, usageHost, {
          tenantId: cfg.tenancyOcid,
          timeUsageStarted: rangeStart,
          timeUsageEnded: tomorrowMidnight,
          granularity: 'DAILY',
          queryType: 'COST',
          groupBy: ['service'],
        }).catch(() => {
          subCallDegraded = true;
          return { items: [] as RawOciUsageItem[] };
        });
      }

      return { mtdDailyRes, mtdSkuRes, prevMonthRes, rangeDailyRes };
    };

    const [usageData, budgetsRes, resources, tenancyInfo] = await Promise.all([
      fetchUsageSequence(),
      client
        .request<RawOciBudget[]>({
          host: budgetHost,
          pathWithQuery: `/20190111/budgets?compartmentId=${encodeURIComponent(cfg.tenancyOcid)}&lifecycleState=ACTIVE`,
          method: 'GET',
          timeoutMs: 12_000,
        })
        .then((items) => ({ items: Array.isArray(items) ? items : [], warning: null as string | null }))
        .catch((err) => ({
          items: [] as RawOciBudget[],
          warning:
            err instanceof Error
              ? `Budgets OCI indisponíveis (política opcional: "Allow group <grupo> to read usage-budgets in tenancy"): ${err.message}`
              : 'Budgets OCI indisponíveis.',
        })),
      this.fetchResourcesInventory(client, cfg),
      cfg.tenancyName
        ? Promise.resolve({ name: cfg.tenancyName })
        : client
            .request<RawOciTenancy>({
              host: `identity.${cfg.region}.oraclecloud.com`,
              pathWithQuery: `/20160918/tenancies/${encodeURIComponent(cfg.tenancyOcid)}`,
              method: 'GET',
              timeoutMs: 10_000,
            })
            .catch(() => ({ name: undefined })),
    ]);

    const { mtdDailyRes, mtdSkuRes, prevMonthRes, rangeDailyRes } = usageData;

    const mtdAgg = aggregateUsageItems({
      dailyItems: mtdDailyRes.items ?? [],
      skuItems: mtdSkuRes.items ?? [],
      defaultCurrency: cfg.currencyHint || 'BRL',
    });

    const chartAgg =
      range === 'mtd' || !rangeDailyRes
        ? mtdAgg
        : aggregateUsageItems({
            dailyItems: rangeDailyRes.items ?? [],
            skuItems: mtdSkuRes.items ?? [],
            defaultCurrency: mtdAgg.currency,
          });

    const previousMonthCost = roundMoney(
      (prevMonthRes.items ?? []).reduce(
        (acc, i) => acc + (typeof i.computedAmount === 'number' ? i.computedAmount : 0),
        0,
      ),
    );
    const currentMonthCost = mtdAgg.totalCost;
    const dailyAverageCost = roundMoney(currentMonthCost / elapsedDays);
    const projectedMonthCost = roundMoney(dailyAverageCost * daysInMonth);
    const monthDeltaPercent =
      previousMonthCost > 0
        ? roundMetric(((currentMonthCost - previousMonthCost) / previousMonthCost) * 100, 1)
        : currentMonthCost > 0
          ? 100
          : 0;

    const budgets: OciBudgetSummary[] = budgetsRes.items.map((b) => ({
      id: b.id ?? '',
      displayName: b.displayName ?? 'Orçamento OCI',
      amount: typeof b.amount === 'number' ? roundMoney(b.amount) : 0,
      actualSpend: typeof b.actualSpend === 'number' ? roundMoney(b.actualSpend) : null,
      forecastedSpend: typeof b.forecastedSpend === 'number' ? roundMoney(b.forecastedSpend) : null,
      resetPeriod: b.resetPeriod ?? 'MONTHLY',
      targetType: b.targetType ?? 'COMPARTMENT',
      alertRuleCount: typeof b.alertRuleCount === 'number' ? b.alertRuleCount : 0,
      timeSpendComputed: b.timeSpendComputed ?? null,
    }));

    const alwaysFreeQuotas = buildAlwaysFreeQuotas(mtdAgg.bySku, resources);

    const overview: OciCostOverview = {
      configured: true,
      region: cfg.region,
      tenancyName: tenancyInfo.name ?? cfg.tenancyName ?? null,
      currency: mtdAgg.currency,
      range,
      currentMonthCost,
      previousMonthCost,
      monthDeltaPercent,
      projectedMonthCost,
      dailyAverageCost,
      rangeTotalCost: chartAgg.totalCost,
      isAlwaysFreeZero: currentMonthCost < 0.01,
      dailyPoints: chartAgg.dailyPoints,
      byService: chartAgg.byService,
      bySku: mtdAgg.bySku,
      alwaysFreeQuotas,
      budgets,
      budgetsWarning: budgetsRes.warning,
      resources,
      fetchedAt: new Date().toISOString(),
      cached: false,
      error: null,
    };

    // Só grava em cache se a configuração OCI não foi alterada/removida durante o fetch;
    // se alguma subconsulta degradou (ex: 429 transitório), reduz TTL para 60s em vez de 15 min
    if (this.configGeneration === gen) {
      const ttl = subCallDegraded ? 60_000 : CACHE_TTL_MS;
      this.overviewCache.set(range, { data: overview, expiresAt: Date.now() + ttl });
    }
    return overview;
  }

  async getQuickSummary(): Promise<OciQuickSummary> {
    const cfg = await this.loadStoredConfig();
    if (!cfg) {
      return {
        configured: false,
        region: null,
        tenancyName: null,
        currency: 'BRL',
        currentMonthCost: 0,
        projectedMonthCost: 0,
        isAlwaysFreeZero: true,
        topService: null,
        fetchedAt: null,
        error: null,
      };
    }

    try {
      const ov = await this.getCostOverview('mtd', { forceRefresh: false });
      return {
        configured: true,
        region: ov.region,
        tenancyName: ov.tenancyName,
        currency: ov.currency,
        currentMonthCost: ov.currentMonthCost,
        projectedMonthCost: ov.projectedMonthCost,
        isAlwaysFreeZero: ov.isAlwaysFreeZero,
        topService: ov.byService[0]?.service ?? null,
        fetchedAt: ov.fetchedAt,
        error: null,
      };
    } catch (err) {
      return {
        configured: true,
        region: cfg.region,
        tenancyName: cfg.tenancyName || null,
        currency: cfg.currencyHint || 'BRL',
        currentMonthCost: 0,
        projectedMonthCost: 0,
        isAlwaysFreeZero: true,
        topService: null,
        fetchedAt: null,
        error: err instanceof Error ? err.message : 'Erro ao consultar custos OCI.',
      };
    }
  }
}
