import { z } from 'zod';

export const OCI_REGION_RE = /^[a-z]{2}-[a-z0-9-]+-\d+$/;
export const OCI_OCID_RE = /^ocid1\.[a-z0-9_]+\.[a-z0-9_-]+\.[a-z0-9_-]*\.[a-z0-9]+$/i;
export const OCI_FINGERPRINT_RE = /^(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/i;

export const OciCostRangeSchema = z.enum(['mtd', '30d', '90d']);

export const OciConfigPublicSchema = z.object({
  configured: z.boolean(),
  tenancyOcid: z.string(),
  userOcid: z.string(),
  fingerprint: z.string(),
  region: z.string(),
  compartmentOcid: z.string(),
  tenancyName: z.string(),
  currencyHint: z.string(),
  hasPrivateKey: z.boolean(),
  keyPreview: z.string(),
  hasPendingKeypair: z.boolean(),
  pendingKeyFingerprint: z.string().nullable(),
  updatedAt: z.string().datetime().nullable(),
});

export const SaveOciConfigBodySchema = z.object({
  tenancyOcid: z.string().trim().regex(OCI_OCID_RE, 'Tenancy OCID inválido (ex: ocid1.tenancy.oc1..aaaa...).'),
  userOcid: z.string().trim().regex(OCI_OCID_RE, 'User OCID inválido (ex: ocid1.user.oc1..aaaa...).'),
  region: z.string().trim().toLowerCase().regex(OCI_REGION_RE, 'Região OCI inválida (ex: sa-saopaulo-1).'),
  fingerprint: z
    .string()
    .trim()
    .toLowerCase()
    .regex(OCI_FINGERPRINT_RE, 'Fingerprint inválido (formato xx:xx:...:xx).')
    .optional()
    .or(z.literal('')),
  compartmentOcid: z
    .string()
    .trim()
    .regex(OCI_OCID_RE, 'Compartment OCID inválido.')
    .optional()
    .or(z.literal('')),
  privateKeyPem: z.string().max(16 * 1024).optional(),
  usePendingKey: z.boolean().optional(),
  currencyHint: z.string().trim().toUpperCase().max(8).optional(),
});

export const OciGeneratedKeypairSchema = z.object({
  publicKeyPem: z.string(),
  fingerprint: z.string(),
  generatedAt: z.string().datetime(),
});

export const OciTestConnectionResultSchema = z.object({
  ok: z.boolean(),
  tenancyName: z.string().nullable(),
  homeRegionKey: z.string().nullable(),
  usageApiReachable: z.boolean(),
  usageApiError: z.string().nullable(),
  currency: z.string().nullable(),
  latencyMs: z.number().nonnegative(),
  message: z.string(),
});

export const OciDailyCostPointSchema = z.object({
  date: z.string(), // YYYY-MM-DD
  amount: z.number(),
  byService: z.record(z.string(), z.number()),
});

export const OciServiceBreakdownSchema = z.object({
  service: z.string(),
  amount: z.number(),
  sharePercent: z.number(),
});

export const OciSkuBreakdownSchema = z.object({
  service: z.string(),
  skuName: z.string(),
  skuPartNumber: z.string().nullable(),
  quantity: z.number(),
  unit: z.string(),
  amount: z.number(),
  isAlwaysFree: z.boolean(),
});

export const OciBudgetSummarySchema = z.object({
  id: z.string(),
  displayName: z.string(),
  amount: z.number(),
  actualSpend: z.number().nullable(),
  forecastedSpend: z.number().nullable(),
  resetPeriod: z.string(),
  targetType: z.string(),
  alertRuleCount: z.number().int().nonnegative(),
  timeSpendComputed: z.string().nullable(),
});

export const OciAlwaysFreeQuotaSchema = z.object({
  id: z.enum(['ampere_ocpu', 'ampere_ram', 'block_storage', 'outbound_egress', 'object_storage']),
  label: z.string(),
  unit: z.string(),
  used: z.number().nonnegative(),
  limit: z.number().positive(),
  percent: z.number().nonnegative(),
  status: z.enum(['ok', 'warning', 'exceeded']),
  detail: z.string(),
});

export const OciComputeInstanceItemSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  shape: z.string(),
  lifecycleState: z.string(),
  ocpus: z.number().nullable(),
  memoryInGBs: z.number().nullable(),
  availabilityDomain: z.string(),
  isAlwaysFreeShape: z.boolean(),
});

export const OciVolumeItemSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  kind: z.enum(['boot', 'block']),
  sizeInGBs: z.number().nonnegative(),
  lifecycleState: z.string(),
  vpusPerGB: z.number().nullable(),
});

export const OciPublicIpItemSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  ipAddress: z.string(),
  lifetime: z.string(),
  lifecycleState: z.string(),
  assigned: z.boolean(),
});

export const OciResourcesInventorySchema = z.object({
  instances: z.array(OciComputeInstanceItemSchema),
  volumes: z.array(OciVolumeItemSchema),
  publicIps: z.array(OciPublicIpItemSchema),
  totalStorageGb: z.number().nonnegative(),
  totalAmpereOcpus: z.number().nonnegative(),
  totalAmpereMemoryGb: z.number().nonnegative(),
  warnings: z.array(z.string()),
  permissionWarning: z.string().nullable(),
});

export const OciCostOverviewSchema = z.object({
  configured: z.boolean(),
  region: z.string(),
  tenancyName: z.string().nullable(),
  currency: z.string(),
  range: OciCostRangeSchema,
  currentMonthCost: z.number(),
  previousMonthCost: z.number(),
  monthDeltaPercent: z.number().nullable(),
  projectedMonthCost: z.number(),
  dailyAverageCost: z.number(),
  rangeTotalCost: z.number(),
  isAlwaysFreeZero: z.boolean(),
  dailyPoints: z.array(OciDailyCostPointSchema),
  byService: z.array(OciServiceBreakdownSchema),
  bySku: z.array(OciSkuBreakdownSchema),
  alwaysFreeQuotas: z.array(OciAlwaysFreeQuotaSchema),
  budgets: z.array(OciBudgetSummarySchema),
  budgetsWarning: z.string().nullable(),
  resources: OciResourcesInventorySchema,
  fetchedAt: z.string().datetime(),
  cached: z.boolean(),
  error: z.string().nullable(),
});

export const OciQuickSummarySchema = z.object({
  configured: z.boolean(),
  region: z.string().nullable(),
  tenancyName: z.string().nullable(),
  currency: z.string(),
  currentMonthCost: z.number(),
  projectedMonthCost: z.number(),
  isAlwaysFreeZero: z.boolean(),
  topService: z.string().nullable(),
  fetchedAt: z.string().datetime().nullable(),
  error: z.string().nullable(),
});

export type OciCostRange = z.infer<typeof OciCostRangeSchema>;
export type OciConfigPublic = z.infer<typeof OciConfigPublicSchema>;
export type SaveOciConfigBody = z.infer<typeof SaveOciConfigBodySchema>;
export type OciGeneratedKeypair = z.infer<typeof OciGeneratedKeypairSchema>;
export type OciTestConnectionResult = z.infer<typeof OciTestConnectionResultSchema>;
export type OciDailyCostPoint = z.infer<typeof OciDailyCostPointSchema>;
export type OciServiceBreakdown = z.infer<typeof OciServiceBreakdownSchema>;
export type OciSkuBreakdown = z.infer<typeof OciSkuBreakdownSchema>;
export type OciBudgetSummary = z.infer<typeof OciBudgetSummarySchema>;
export type OciAlwaysFreeQuota = z.infer<typeof OciAlwaysFreeQuotaSchema>;
export type OciComputeInstanceItem = z.infer<typeof OciComputeInstanceItemSchema>;
export type OciVolumeItem = z.infer<typeof OciVolumeItemSchema>;
export type OciPublicIpItem = z.infer<typeof OciPublicIpItemSchema>;
export type OciResourcesInventory = z.infer<typeof OciResourcesInventorySchema>;
export type OciCostOverview = z.infer<typeof OciCostOverviewSchema>;
export type OciQuickSummary = z.infer<typeof OciQuickSummarySchema>;
