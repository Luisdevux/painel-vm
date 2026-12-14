import type {
  OciConfigPublic,
  OciCostOverview,
  OciCostRange,
  OciGeneratedKeypair,
  OciQuickSummary,
  OciTestConnectionResult,
  SaveOciConfigBody,
} from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export interface ParsedOciSnippet {
  userOcid?: string;
  tenancyOcid?: string;
  fingerprint?: string;
  region?: string;
}

/**
 * Faz auto-parse do "Configuration File Preview" gerado pelo Console da Oracle Cloud:
 * [DEFAULT]
 * user=ocid1.user.oc1..aaaa...
 * fingerprint=aa:bb:...
 * tenancy=ocid1.tenancy.oc1..aaaa...
 * region=sa-saopaulo-1
 */
export function parseOciConfigSnippet(raw: string): ParsedOciSnippet {
  const out: ParsedOciSnippet = {};
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('[')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const val = line.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'user') out.userOcid = val;
    else if (key === 'tenancy') out.tenancyOcid = val;
    else if (key === 'fingerprint') out.fingerprint = val.toLowerCase();
    else if (key === 'region') out.region = val.toLowerCase();
  }
  return out;
}

export function formatOciCurrency(amount: number, currency = 'BRL'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: currency || 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${currency || 'BRL'} ${safe.toFixed(2)}`;
  }
}

export const ociApi = {
  getConfig: () => apiClient.get<OciConfigPublic>('/api/oci/config'),
  generateKeypair: () => apiClient.post<OciGeneratedKeypair>('/api/oci/keypair/generate'),
  saveConfig: (body: SaveOciConfigBody) => apiClient.put<OciConfigPublic>('/api/oci/config', body),
  deleteConfig: () => apiClient.delete<{ ok: boolean }>('/api/oci/config'),
  testConnection: () => apiClient.post<OciTestConnectionResult>('/api/oci/test'),
  getCosts: (range: OciCostRange = 'mtd', refresh = false) =>
    apiClient.get<OciCostOverview>(
      `/api/oci/costs?range=${encodeURIComponent(range)}${refresh ? '&refresh=true' : ''}`,
    ),
  getSummary: () => apiClient.get<OciQuickSummary>('/api/oci/summary'),
};
