import net from 'node:net';
import type {
  CloudflareAccessApp,
  CloudflareAccessAppsResponse,
  CloudflareAccessSyncResult,
  CloudflareAccessSyncStatus,
  CloudflareAnalyticsCountry,
  CloudflareAnalyticsPoint,
  CloudflareAnalyticsRange,
  CloudflareAnalyticsResponse,
  CloudflareAnalyticsStatusBucket,
  CloudflareApiConfigPublic,
  CloudflareDnsRecord,
  CloudflareFirewallRule,
  CloudflareFirewallRulesResponse,
  CloudflareSecurityLevel,
  CloudflareSslMode,
  CloudflareTunnelRoute,
  CloudflareZoneSettings,
  CreateCloudflareDnsBody,
  CreateCloudflareFirewallRuleBody,
  PublishCloudflareAppBody,
  PurgeCloudflareCacheBody,
  SaveCloudflareApiConfigBody,
  UpdateCloudflareZoneSettingsBody,
  UpsertCloudflareAccessAppBody,
} from '@vmcontrol/shared';
import { AppError, ValidationError } from '../../domain/errors/app-error.js';
import { maskSecretValue } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';

interface StoredCfConfig {
  apiToken: string;
  accountId: string;
  tunnelId: string;
  zoneId: string;
  zoneName: string;
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: Array<{ code: number; message?: string; error?: string }>;
  result?: T;
}

type CfAccessScope = 'account' | 'zone';

interface RawCfAccessPolicy {
  id: string;
  name?: string;
  decision?: string;
  precedence?: number;
  reusable?: boolean;
  include?: Array<Record<string, unknown>>;
  exclude?: Array<Record<string, unknown>>;
  require?: Array<Record<string, unknown>>;
}

interface RawCfAccessApp {
  id: string;
  name?: string;
  domain?: string;
  self_hosted_domains?: string[];
  aud?: string;
  type?: string;
  session_duration?: string;
  created_at?: string;
  policies?: RawCfAccessPolicy[];
  [key: string]: unknown;
}

const VAULT_CF_KEY = 'cloudflare:api';
const CF_API_BASE = 'https://api.cloudflare.com/client/v4';

export class CloudflareApiService {
  private tunnelLock: Promise<unknown> = Promise.resolve();

  constructor(private readonly vault: EncryptedSettingsService) {}

  private async withTunnelLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tunnelLock.catch(() => undefined).then(fn);
    this.tunnelLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async getStored(): Promise<StoredCfConfig | null> {
    return this.vault.getSecret<StoredCfConfig | null>(VAULT_CF_KEY, null);
  }

  private toPublic(cfg: StoredCfConfig | null): CloudflareApiConfigPublic {
    if (!cfg) {
      return {
        configured: false,
        accountId: '',
        tunnelId: '',
        zoneId: '',
        zoneName: '',
        tokenPreview: '',
      };
    }
    return {
      configured: Boolean(cfg.apiToken && cfg.accountId && cfg.tunnelId && cfg.zoneId),
      accountId: cfg.accountId,
      tunnelId: cfg.tunnelId,
      zoneId: cfg.zoneId,
      zoneName: cfg.zoneName,
      tokenPreview: maskSecretValue(cfg.apiToken, 4, 4),
    };
  }

  async getPublicConfig(): Promise<CloudflareApiConfigPublic> {
    return this.toPublic(await this.getStored());
  }

  async saveConfig(body: SaveCloudflareApiConfigBody): Promise<CloudflareApiConfigPublic> {
    const current = await this.getStored();
    const apiToken = body.apiToken?.trim() || current?.apiToken || '';
    if (!apiToken) {
      throw new ValidationError('Cloudflare API Token é obrigatório na configuração inicial.');
    }
    const next: StoredCfConfig = {
      apiToken,
      accountId: body.accountId.trim(),
      tunnelId: body.tunnelId.trim(),
      zoneId: body.zoneId.trim(),
      zoneName: body.zoneName.trim(),
    };
    await this.vault.setSecret(VAULT_CF_KEY, next);
    return this.toPublic(next);
  }

  private async cfRequest<T>(
    cfg: StoredCfConfig,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    apiPath: string,
    body?: unknown,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    timer.unref?.();
    try {
      let res: Response;
      try {
        res = await fetch(`${CF_API_BASE}${apiPath}`, {
          method,
          headers: {
            Authorization: `Bearer ${cfg.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        throw new AppError(
          isAbort ? 504 : 502,
          'COMMAND_FAILED',
          `Falha ao comunicar com a API Cloudflare: ${err instanceof Error ? err.message : 'erro de rede'}`,
        );
      }
      const json = (await res.json().catch(() => ({}))) as CfEnvelope<T>;
      if (!res.ok || !json.success) {
        const msg =
          json.errors
            ?.map((e) => e.message || e.error)
            .filter(Boolean)
            .join('; ') || `Cloudflare API HTTP ${res.status}`;
        // Nunca repassa 401/403 do Cloudflare como status de autenticação do painel
        const mappedStatus =
          res.status === 401 || res.status === 403
            ? 502
            : res.status >= 400 && res.status < 500
              ? 400
              : 502;
        const prefix =
          res.status === 401 || res.status === 403
            ? `Token da API Cloudflare sem permissão ou inválido (HTTP ${res.status}): `
            : res.status === 404
              ? `Recurso não encontrado na Cloudflare (HTTP 404): `
              : '';
        throw new AppError(mappedStatus, 'COMMAND_FAILED', `${prefix}${msg}`);
      }
      return json.result as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private async requireConfig(): Promise<StoredCfConfig> {
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || !cfg.accountId || !cfg.tunnelId || !cfg.zoneId) {
      throw new ValidationError(
        'Configure primeiro o Cloudflare API Token, Account ID, Tunnel ID e Zone ID.',
      );
    }
    return cfg;
  }

  async getTunnelRoutes(): Promise<{ configured: boolean; routes: CloudflareTunnelRoute[] }> {
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || !cfg.accountId || !cfg.tunnelId) {
      return { configured: false, routes: [] };
    }
    const result = await this.cfRequest<{
      config?: { ingress?: Array<{ hostname?: string; service: string; path?: string }> };
    }>(cfg, 'GET', `/accounts/${encodeURIComponent(cfg.accountId)}/cfd_tunnel/${encodeURIComponent(cfg.tunnelId)}/configurations`);

    const ingress = result?.config?.ingress ?? [];
    const routes: CloudflareTunnelRoute[] = ingress
      .filter((r) => Boolean(r.hostname))
      .map((r) => ({
        hostname: r.hostname!,
        service: r.service,
        ...(r.path ? { path: r.path } : {}),
      }));

    return { configured: true, routes };
  }

  async saveTunnelRoutes(routes: CloudflareTunnelRoute[]): Promise<CloudflareTunnelRoute[]> {
    return this.withTunnelLock(() => this.saveTunnelRoutesUnlocked(routes));
  }

  private async saveTunnelRoutesUnlocked(routes: CloudflareTunnelRoute[]): Promise<CloudflareTunnelRoute[]> {
    const cfg = await this.requireConfig();
    const currentRes = await this.cfRequest<{
      config?: {
        ingress?: Array<{ hostname?: string; service: string; path?: string; [k: string]: unknown }>;
        [k: string]: unknown;
      };
    }>(cfg, 'GET', `/accounts/${encodeURIComponent(cfg.accountId)}/cfd_tunnel/${encodeURIComponent(cfg.tunnelId)}/configurations`);

    const existingConfig = currentRes?.config ?? {};
    const existingIngress = existingConfig.ingress ?? [];
    const catchAll = existingIngress.find((r) => !r.hostname) ?? { service: 'http_status:404' };

    // Preserva originRequest e demais propriedades avançadas de regras já existentes no Cloudflare
    const existingByKey = new Map<string, Record<string, unknown>>();
    for (const rule of existingIngress) {
      if (!rule.hostname) continue;
      const key = `${rule.hostname.trim().toLowerCase()}|${(rule.path ?? '').trim()}`;
      if (!existingByKey.has(key)) {
        existingByKey.set(key, rule);
      }
    }

    const nextIngress = [
      ...routes.map((r) => {
        const hostname = r.hostname.trim();
        const service = r.service.trim();
        const trimmedPath = r.path?.trim();
        const key = `${hostname.toLowerCase()}|${trimmedPath ?? ''}`;
        const prev = existingByKey.get(key) ?? {};
        const merged: Record<string, unknown> = {
          ...prev,
          hostname,
          service,
        };
        if (trimmedPath) {
          merged.path = trimmedPath;
        } else {
          delete merged.path;
        }
        return merged;
      }),
      catchAll,
    ];

    await this.cfRequest(
      cfg,
      'PUT',
      `/accounts/${encodeURIComponent(cfg.accountId)}/cfd_tunnel/${encodeURIComponent(cfg.tunnelId)}/configurations`,
      { config: { ...existingConfig, ingress: nextIngress } },
    );

    return routes;
  }

  async listDnsRecords(): Promise<{ configured: boolean; records: CloudflareDnsRecord[] }> {
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || !cfg.zoneId) {
      return { configured: false, records: [] };
    }
    type RawCfDnsRecord = {
      id: string;
      type: string;
      name: string;
      content: string;
      proxied?: boolean;
      ttl: number;
      modified_on?: string;
    };
    const allRecords: RawCfDnsRecord[] = [];
    const perPage = 100;
    const maxPages = 10;
    for (let page = 1; page <= maxPages; page++) {
      const pageItems = await this.cfRequest<RawCfDnsRecord[]>(
        cfg,
        'GET',
        `/zones/${encodeURIComponent(cfg.zoneId)}/dns_records?per_page=${perPage}&page=${page}`,
      );
      if (!Array.isArray(pageItems) || pageItems.length === 0) break;
      allRecords.push(...pageItems);
      if (pageItems.length < perPage) break;
    }

    return {
      configured: true,
      records: allRecords.map((r) => ({
        id: r.id,
        type: r.type,
        name: r.name,
        content: r.content,
        proxied: Boolean(r.proxied),
        ttl: r.ttl,
        modifiedOn: r.modified_on ?? null,
      })),
    };
  }

  async createDnsRecord(body: CreateCloudflareDnsBody): Promise<CloudflareDnsRecord> {
    const cfg = await this.requireConfig();
    const created = await this.cfRequest<{
      id: string;
      type: string;
      name: string;
      content: string;
      proxied?: boolean;
      ttl: number;
      modified_on?: string;
    }>(cfg, 'POST', `/zones/${encodeURIComponent(cfg.zoneId)}/dns_records`, {
      type: body.type,
      name: body.name,
      content: body.content,
      proxied: body.proxied,
      ttl: body.ttl,
    });

    return {
      id: created.id,
      type: created.type,
      name: created.name,
      content: created.content,
      proxied: Boolean(created.proxied),
      ttl: created.ttl,
      modifiedOn: created.modified_on ?? null,
    };
  }

  async deleteDnsRecord(recordId: string): Promise<void> {
    const cfg = await this.requireConfig();
    await this.cfRequest(
      cfg,
      'DELETE',
      `/zones/${encodeURIComponent(cfg.zoneId)}/dns_records/${encodeURIComponent(recordId)}`,
    );
  }

  async publishAppRoute(body: PublishCloudflareAppBody): Promise<{
    routes: CloudflareTunnelRoute[];
    dnsCreated: boolean;
    dnsMessage: string;
  }> {
    return this.withTunnelLock(async () => {
      const cfg = await this.requireConfig();
      const { routes } = await this.getTunnelRoutes();
      const hostLower = body.hostname.trim().toLowerCase();

      const filtered = routes.filter(
        (r) => !(r.hostname.toLowerCase() === hostLower && (r.path ?? '') === (body.path?.trim() ?? '')),
      );
      const nextRoutes: CloudflareTunnelRoute[] = [
        {
          hostname: hostLower,
          service: body.service.trim(),
          ...(body.path?.trim() ? { path: body.path.trim() } : {}),
        },
        ...filtered,
      ];
      await this.saveTunnelRoutesUnlocked(nextRoutes);

      let dnsCreated = false;
      let dnsMessage = 'Criação automática de DNS desativada.';
      if (body.createDnsCname) {
        const targetCname = `${cfg.tunnelId}.cfargotunnel.com`;
        const existing = await this.listDnsRecords();
        const alreadyExists = existing.records.some(
          (r) => r.name.toLowerCase() === hostLower && (r.type === 'CNAME' || r.type === 'A'),
        );
        if (alreadyExists) {
          dnsMessage = `Registro DNS para ${hostLower} já existia e foi mantido.`;
        } else {
          await this.createDnsRecord({
            type: 'CNAME',
            name: hostLower,
            content: targetCname,
            proxied: true,
            ttl: 1,
          });
          dnsCreated = true;
          dnsMessage = `CNAME proxied criado: ${hostLower} → ${targetCname}`;
        }
      }

      return { routes: nextRoutes, dnsCreated, dnsMessage };
    });
  }

  async unpublishAppRoute(
    hostname: string,
    deleteDnsRecord = true,
  ): Promise<{ routeRemoved: boolean; dnsDeleted: boolean; message: string }> {
    return this.withTunnelLock(async () => {
      const cfg = await this.getStored();
      if (!cfg || !cfg.apiToken || !cfg.accountId || !cfg.tunnelId || !cfg.zoneId) {
        return { routeRemoved: false, dnsDeleted: false, message: 'Cloudflare API não configurada.' };
      }
      const hostLower = hostname.trim().toLowerCase();
      const { routes } = await this.getTunnelRoutes();
      const remaining = routes.filter((r) => r.hostname.toLowerCase() !== hostLower);
      const routeRemoved = remaining.length < routes.length;
      if (routeRemoved) {
        await this.saveTunnelRoutesUnlocked(remaining);
      }

      let dnsDeleted = false;
      if (deleteDnsRecord) {
        const targetCname = `${cfg.tunnelId}.cfargotunnel.com`.toLowerCase();
        const existing = await this.listDnsRecords();
        const matches = existing.records.filter(
          (r) =>
            r.type === 'CNAME' &&
            r.name.toLowerCase() === hostLower &&
            r.content.toLowerCase() === targetCname,
        );
        for (const rec of matches) {
          await this.deleteDnsRecord(rec.id);
          dnsDeleted = true;
        }
      }

      return {
        routeRemoved,
        dnsDeleted,
        message: routeRemoved
          ? `Rota de túnel ${hostLower} removida${dnsDeleted ? ' junto com o CNAME DNS' : ''}.`
          : `Nenhuma rota de túnel encontrada para ${hostLower}.`,
      };
    });
  }

  private async cfGraphql<T>(
    cfg: StoredCfConfig,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(`${CF_API_BASE}/graphql`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: T;
        errors?: Array<{ message: string }>;
      };
      if (!res.ok) {
        const msg = json.errors?.map((e) => e.message).join('; ') || `Cloudflare GraphQL HTTP ${res.status}`;
        const isAuth = res.status === 401 || res.status === 403;
        throw new AppError(
          isAuth ? 502 : res.status === 429 ? 429 : 502,
          'COMMAND_FAILED',
          isAuth
            ? `Token da API Cloudflare sem permissão ou inválido (HTTP ${res.status}): ${msg}`
            : `Erro na API GraphQL da Cloudflare (HTTP ${res.status}): ${msg}`,
        );
      }
      if (json.errors && json.errors.length > 0 && !json.data) {
        throw new AppError(
          502,
          'COMMAND_FAILED',
          json.errors.map((e) => e.message).join('; '),
        );
      }
      if (json.errors && json.errors.length > 0) {
        const authErr = json.errors.find((e) =>
          /auth|permission|forbidden|not authorized|access/i.test(e.message),
        );
        if (authErr) {
          throw new AppError(502, 'COMMAND_FAILED', `Sem permissão GraphQL: ${authErr.message}`);
        }
        const viewer = (json.data as { viewer?: unknown } | undefined)?.viewer;
        if (!viewer) {
          throw new AppError(502, 'COMMAND_FAILED', json.errors.map((e) => e.message).join('; '));
        }
      }
      return json.data as T;
    } finally {
      clearTimeout(timer);
    }
  }

  private isPermissionError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err);
    return /HTTP 401|HTTP 403|sem permissão|not authorized|unauthorized|forbidden|authentication error|access denied/i.test(
      msg,
    );
  }

  // --- ANALYTICS & GRÁFICOS (GRAPHQL FREE-COMPATIBLE) ---
  async getZoneAnalytics(range: CloudflareAnalyticsRange = '24h'): Promise<CloudflareAnalyticsResponse> {
    const emptyTotals = {
      requests: 0,
      cachedRequests: 0,
      cacheHitPercent: 0,
      bytes: 0,
      cachedBytes: 0,
      threats: 0,
      pageViews: 0,
      uniques: 0,
    };

    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || !cfg.zoneId) {
      return {
        configured: false,
        range,
        permissionError: null,
        totals: emptyTotals,
        series: [],
        statusBreakdown: [],
        topCountries: [],
      };
    }

    const now = new Date();
    const is24h = range === '24h';
    // 7 dias inclusivos: hoje - 6 dias até hoje (7 buckets)
    const sinceDate = new Date(now.getTime() - (is24h ? 24 * 3600_000 : 6 * 86400_000));

    type RawGroup = {
      dimensions?: { datetime?: string; date?: string };
      sum?: {
        requests?: number;
        cachedRequests?: number;
        bytes?: number;
        cachedBytes?: number;
        threats?: number;
        pageViews?: number;
        responseStatusMap?: Array<{ edgeResponseStatus?: number; requests?: number }>;
        countryMap?: Array<{
          clientCountryName?: string;
          requests?: number;
          threats?: number;
          bytes?: number;
        }>;
      };
      uniq?: { uniques?: number };
    };

    const query = is24h
      ? `query ZoneAnalytics24h($zoneTag: String!, $since: Time!, $until: Time!) {
          viewer {
            zones(filter: { zoneTag: $zoneTag }) {
              groups: httpRequests1hGroups(limit: 25, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [datetime_ASC]) {
                dimensions { datetime }
                sum {
                  requests cachedRequests bytes cachedBytes threats pageViews
                  responseStatusMap { edgeResponseStatus requests }
                  countryMap { clientCountryName requests threats bytes }
                }
                uniq { uniques }
              }
            }
          }
        }`
      : `query ZoneAnalytics7d($zoneTag: String!, $since: Date!, $until: Date!) {
          viewer {
            zones(filter: { zoneTag: $zoneTag }) {
              groups: httpRequests1dGroups(limit: 8, filter: { date_geq: $since, date_leq: $until }, orderBy: [date_ASC]) {
                dimensions { date }
                sum {
                  requests cachedRequests bytes cachedBytes threats pageViews
                  responseStatusMap { edgeResponseStatus requests }
                  countryMap { clientCountryName requests threats bytes }
                }
                uniq { uniques }
              }
            }
          }
        }`;

    const variables = is24h
      ? { zoneTag: cfg.zoneId, since: sinceDate.toISOString(), until: now.toISOString() }
      : {
          zoneTag: cfg.zoneId,
          since: sinceDate.toISOString().slice(0, 10),
          until: now.toISOString().slice(0, 10),
        };

    try {
      const data = await this.cfGraphql<{ viewer?: { zones?: Array<{ groups?: RawGroup[] }> } }>(
        cfg,
        query,
        variables,
      );
      const groups = data?.viewer?.zones?.[0]?.groups ?? [];

      const statusCounts: Record<'2xx' | '3xx' | '4xx' | '5xx' | 'other', number> = {
        '2xx': 0,
        '3xx': 0,
        '4xx': 0,
        '5xx': 0,
        other: 0,
      };
      const countryAcc = new Map<string, { requests: number; threats: number; bytes: number }>();

      let totalRequests = 0;
      let totalCachedRequests = 0;
      let totalBytes = 0;
      let totalCachedBytes = 0;
      let totalThreats = 0;
      let totalPageViews = 0;
      let totalUniques = 0;

      const series: CloudflareAnalyticsPoint[] = groups.map((g) => {
        const ts = g.dimensions?.datetime ?? g.dimensions?.date ?? '';
        let label = ts;
        if (is24h && ts) {
          const d = new Date(ts);
          label = Number.isNaN(d.getTime())
            ? ts.slice(11, 16)
            : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        } else if (ts) {
          const [, m, d] = ts.split('-');
          label = m && d ? `${d}/${m}` : ts;
        }

        const requests = g.sum?.requests ?? 0;
        const cachedRequests = g.sum?.cachedRequests ?? 0;
        const bytes = g.sum?.bytes ?? 0;
        const cachedBytes = g.sum?.cachedBytes ?? 0;
        const threats = g.sum?.threats ?? 0;
        const pageViews = g.sum?.pageViews ?? 0;
        const uniques = g.uniq?.uniques ?? 0;

        totalRequests += requests;
        totalCachedRequests += cachedRequests;
        totalBytes += bytes;
        totalCachedBytes += cachedBytes;
        totalThreats += threats;
        totalPageViews += pageViews;
        totalUniques += uniques;

        for (const st of g.sum?.responseStatusMap ?? []) {
          const code = st.edgeResponseStatus ?? 0;
          const cnt = st.requests ?? 0;
          if (code >= 200 && code < 300) statusCounts['2xx'] += cnt;
          else if (code >= 300 && code < 400) statusCounts['3xx'] += cnt;
          else if (code >= 400 && code < 500) statusCounts['4xx'] += cnt;
          else if (code >= 500 && code < 600) statusCounts['5xx'] += cnt;
          else statusCounts.other += cnt;
        }

        for (const c of g.sum?.countryMap ?? []) {
          const code = c.clientCountryName || 'Desconhecido';
          const prev = countryAcc.get(code) ?? { requests: 0, threats: 0, bytes: 0 };
          prev.requests += c.requests ?? 0;
          prev.threats += c.threats ?? 0;
          prev.bytes += c.bytes ?? 0;
          countryAcc.set(code, prev);
        }

        return {
          ts,
          label,
          requests,
          cachedRequests,
          bytes,
          cachedBytes,
          threats,
          pageViews,
          uniques,
        };
      });

      const cacheHitPercent =
        totalRequests > 0
          ? Math.min(100, Math.max(0, Number(((totalCachedRequests / totalRequests) * 100).toFixed(1))))
          : 0;

      const statusBreakdown: CloudflareAnalyticsStatusBucket[] = (
        ['2xx', '3xx', '4xx', '5xx', 'other'] as const
      )
        .map((group) => ({ group, requests: statusCounts[group] }))
        .filter((s) => s.requests > 0 || s.group !== 'other');

      const topCountries: CloudflareAnalyticsCountry[] = Array.from(countryAcc.entries())
        .map(([country, vals]) => ({ country, ...vals }))
        .sort((a, b) => b.requests - a.requests)
        .slice(0, 10);

      return {
        configured: true,
        range,
        permissionError: null,
        totals: {
          requests: totalRequests,
          cachedRequests: totalCachedRequests,
          cacheHitPercent,
          bytes: totalBytes,
          cachedBytes: totalCachedBytes,
          threats: totalThreats,
          pageViews: totalPageViews,
          uniques: totalUniques,
        },
        series,
        statusBreakdown,
        topCountries,
      };
    } catch (err) {
      if (this.isPermissionError(err)) {
        return {
          configured: true,
          range,
          permissionError:
            'Permissão ausente no token da Cloudflare: adicione "Zone → Analytics → Read" para exibir os gráficos de tráfego.',
          totals: emptyTotals,
          series: [],
          statusBreakdown: [],
          topCountries: [],
        };
      }
      throw err;
    }
  }

  // --- ZONE SETTINGS (CACHE, SSL/TLS, UNDER ATTACK, HTTP/3, BROTLI) ---
  async getZoneSettings(): Promise<CloudflareZoneSettings> {
    const fallback: CloudflareZoneSettings = {
      configured: false,
      permissionError: null,
      ssl: 'full',
      alwaysUseHttps: true,
      securityLevel: 'medium',
      developmentMode: false,
      developmentModeRemainingSeconds: 0,
      http3: true,
      brotli: true,
      minTlsVersion: '1.2',
    };
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || !cfg.zoneId) return fallback;

    try {
      const items = await this.cfRequest<
        Array<{ id: string; value: unknown; time_remaining?: number }>
      >(cfg, 'GET', `/zones/${encodeURIComponent(cfg.zoneId)}/settings`);

      const byId = new Map(items.map((item) => [item.id, item]));
      const sslRaw = String(byId.get('ssl')?.value ?? 'full');
      const secRaw = String(byId.get('security_level')?.value ?? 'medium');
      const devEntry = byId.get('development_mode');

      const validSsl: CloudflareSslMode[] = ['off', 'flexible', 'full', 'strict'];
      const validSec: CloudflareSecurityLevel[] = [
        'off',
        'essentially_off',
        'low',
        'medium',
        'high',
        'under_attack',
      ];

      return {
        configured: true,
        permissionError: null,
        ssl: validSsl.includes(sslRaw as CloudflareSslMode) ? (sslRaw as CloudflareSslMode) : 'full',
        alwaysUseHttps: byId.get('always_use_https')?.value === 'on',
        securityLevel: validSec.includes(secRaw as CloudflareSecurityLevel)
          ? (secRaw as CloudflareSecurityLevel)
          : 'medium',
        developmentMode: devEntry?.value === 'on',
        developmentModeRemainingSeconds: Math.max(
          0,
          Math.round(Number(devEntry?.time_remaining ?? 0) || 0),
        ),
        http3: byId.get('http3')?.value === 'on',
        brotli: byId.get('brotli')?.value === 'on',
        minTlsVersion: String(byId.get('min_tls_version')?.value ?? '1.2'),
      };
    } catch (err) {
      if (this.isPermissionError(err)) {
        return {
          ...fallback,
          configured: true,
          permissionError:
            'Permissão ausente no token da Cloudflare: adicione "Zone → Zone Settings → Write" para gerenciar SSL, Modo Dev e Under Attack.',
        };
      }
      throw err;
    }
  }

  async updateZoneSettings(
    body: UpdateCloudflareZoneSettingsBody,
  ): Promise<CloudflareZoneSettings> {
    const cfg = await this.requireConfig();
    const items: Array<{ id: string; value: string }> = [];
    if (body.ssl !== undefined) items.push({ id: 'ssl', value: body.ssl });
    if (body.alwaysUseHttps !== undefined) {
      items.push({ id: 'always_use_https', value: body.alwaysUseHttps ? 'on' : 'off' });
    }
    if (body.securityLevel !== undefined) {
      items.push({ id: 'security_level', value: body.securityLevel });
    }
    if (body.developmentMode !== undefined) {
      items.push({ id: 'development_mode', value: body.developmentMode ? 'on' : 'off' });
    }
    if (body.http3 !== undefined) items.push({ id: 'http3', value: body.http3 ? 'on' : 'off' });
    if (body.brotli !== undefined) items.push({ id: 'brotli', value: body.brotli ? 'on' : 'off' });
    if (body.minTlsVersion !== undefined) {
      items.push({ id: 'min_tls_version', value: body.minTlsVersion });
    }
    if (items.length === 0) {
      throw new ValidationError('Nenhuma configuração informada para atualizar.');
    }
    await this.cfRequest(cfg, 'PATCH', `/zones/${encodeURIComponent(cfg.zoneId)}/settings`, {
      items,
    });
    return this.getZoneSettings();
  }

  async purgeCache(body: PurgeCloudflareCacheBody): Promise<{ ok: boolean; message: string }> {
    const cfg = await this.requireConfig();
    if (body.purgeEverything) {
      await this.cfRequest(cfg, 'POST', `/zones/${encodeURIComponent(cfg.zoneId)}/purge_cache`, {
        purge_everything: true,
      });
      return { ok: true, message: 'Todo o cache da zona Cloudflare foi limpo com sucesso.' };
    }
    const files = (body.files ?? []).map((u) => u.trim()).filter(Boolean);
    if (files.length === 0) {
      throw new ValidationError('Informe ao menos uma URL para limpar ou selecione Limpar Tudo.');
    }
    if (files.length > 30) {
      throw new ValidationError('A API da Cloudflare aceita no máximo 30 URLs por limpeza.');
    }
    for (const fileUrl of files) {
      let parsed: URL;
      try {
        parsed = new URL(fileUrl);
      } catch {
        throw new ValidationError(`URL inválida para limpeza de cache: ${fileUrl}`);
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new ValidationError(`Apenas URLs HTTP/HTTPS são aceitas na limpeza de cache: ${fileUrl}`);
      }
    }
    await this.cfRequest(cfg, 'POST', `/zones/${encodeURIComponent(cfg.zoneId)}/purge_cache`, {
      files,
    });
    return { ok: true, message: `Cache limpo para ${files.length} URL(s).` };
  }

  // --- CLOUDFLARE ACCESS (ZERO TRUST SSO APPS & POLICIES) ---
  private normalizeAccessDomain(raw?: string): string {
    return (raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
  }

  private getAppDomains(app: Pick<RawCfAccessApp, 'domain' | 'self_hosted_domains'>): string[] {
    const domains = new Set<string>();
    const primary = this.normalizeAccessDomain(app.domain);
    if (primary) domains.add(primary);
    for (const d of app.self_hosted_domains ?? []) {
      const clean = this.normalizeAccessDomain(d);
      if (clean) domains.add(clean);
    }
    return Array.from(domains);
  }

  private extractOriginHostname(publicOrigin?: string): string {
    if (!publicOrigin?.trim()) return '';
    try {
      return new URL(publicOrigin.trim()).hostname.toLowerCase();
    } catch {
      return this.normalizeAccessDomain(publicOrigin);
    }
  }

  private isPanelAccessAppMatch(
    app: Pick<RawCfAccessApp, 'aud' | 'domain' | 'self_hosted_domains'>,
    panelAud?: string,
    publicOrigin?: string,
  ): boolean {
    const cleanAud = (panelAud ?? '').trim();
    if (cleanAud && app.aud && app.aud.trim() === cleanAud) {
      return true;
    }
    const targetHost = this.extractOriginHostname(publicOrigin);
    if (targetHost && this.getAppDomains(app).includes(targetHost)) {
      return true;
    }
    return false;
  }

  private isScopeFallbackError(err: unknown): boolean {
    if (this.isPermissionError(err)) return true;
    const msg = err instanceof Error ? err.message : String(err);
    return /HTTP 404|não encontrado|not found|does not exist|invalid_app_id|unknown_application/i.test(msg);
  }

  private accessScopePrefix(cfg: StoredCfConfig, scope: CfAccessScope): string {
    return scope === 'zone'
      ? `/zones/${encodeURIComponent(cfg.zoneId)}/access`
      : `/accounts/${encodeURIComponent(cfg.accountId)}/access`;
  }

  /**
   * Consulta aplicativos Access nos escopos Account e Zone em paralelo.
   * Quando um API Token possui apenas permissão de Zona (Zone → Access: Apps and Policies),
   * a rota `/accounts/{id}/access/apps` retorna `[]` silenciosamente enquanto
   * `/zones/{zoneId}/access/apps` lista normalmente os apps da zona (incluindo o próprio painel).
   */
  private async fetchAllAccessAppsRaw(
    cfg: StoredCfConfig,
  ): Promise<Array<{ app: RawCfAccessApp; scope: CfAccessScope }>> {
    const attempts: Array<{ scope: CfAccessScope; path: string }> = [];
    if (cfg.accountId) {
      attempts.push({
        scope: 'account',
        path: `/accounts/${encodeURIComponent(cfg.accountId)}/access/apps?per_page=100`,
      });
    }
    if (cfg.zoneId) {
      attempts.push({
        scope: 'zone',
        path: `/zones/${encodeURIComponent(cfg.zoneId)}/access/apps?per_page=100`,
      });
    }
    if (attempts.length === 0) return [];

    const settled = await Promise.allSettled(
      attempts.map((a) => this.cfRequest<RawCfAccessApp[]>(cfg, 'GET', a.path)),
    );

    const byId = new Map<string, { app: RawCfAccessApp; scope: CfAccessScope }>();
    let anySuccess = false;
    let firstError: unknown = null;

    for (let i = 0; i < attempts.length; i++) {
      const res = settled[i]!;
      const { scope } = attempts[i]!;
      if (res.status === 'fulfilled') {
        anySuccess = true;
        for (const app of res.value ?? []) {
          if (!app?.id) continue;
          const existing = byId.get(app.id);
          if (!existing) {
            byId.set(app.id, { app, scope });
          } else {
            const mergedPolicies =
              existing.app.policies && existing.app.policies.length > 0
                ? existing.app.policies
                : app.policies;
            if (scope === 'account' && existing.scope !== 'account') {
              byId.set(app.id, { app: { ...app, policies: mergedPolicies }, scope: 'account' });
            } else if (mergedPolicies && (!existing.app.policies || existing.app.policies.length === 0)) {
              byId.set(app.id, {
                app: { ...existing.app, policies: mergedPolicies },
                scope: existing.scope,
              });
            }
          }
        }
      } else if (!firstError) {
        firstError = res.reason;
      }
    }

    if (!anySuccess && firstError) {
      throw firstError;
    }

    return Array.from(byId.values());
  }

  private async resolveAccessAppById(
    cfg: StoredCfConfig,
    appId: string,
    preferredScope?: CfAccessScope,
  ): Promise<{ app: RawCfAccessApp; scope: CfAccessScope } | null> {
    const order: CfAccessScope[] =
      preferredScope === 'zone' ? ['zone', 'account'] : ['account', 'zone'];

    for (const scope of order) {
      if (scope === 'account' && !cfg.accountId) continue;
      if (scope === 'zone' && !cfg.zoneId) continue;
      try {
        const app = await this.cfRequest<RawCfAccessApp>(
          cfg,
          'GET',
          `${this.accessScopePrefix(cfg, scope)}/apps/${encodeURIComponent(appId)}`,
        );
        if (app?.id) return { app, scope };
      } catch (err) {
        if (!this.isScopeFallbackError(err)) {
          throw err;
        }
      }
    }
    return null;
  }

  private async fetchAccessAppPolicies(
    cfg: StoredCfConfig,
    appId: string,
    scope: CfAccessScope,
    inlineFallback?: RawCfAccessPolicy[],
  ): Promise<RawCfAccessPolicy[]> {
    try {
      const policies = await this.cfRequest<RawCfAccessPolicy[]>(
        cfg,
        'GET',
        `${this.accessScopePrefix(cfg, scope)}/apps/${encodeURIComponent(appId)}/policies`,
      );
      return Array.isArray(policies) ? policies : [];
    } catch (err) {
      if (inlineFallback && inlineFallback.length > 0) {
        return inlineFallback;
      }
      throw err;
    }
  }

  private async updateAllowPolicy(
    cfg: StoredCfConfig,
    appId: string,
    scope: CfAccessScope,
    policy: RawCfAccessPolicy,
    nextInclude: Array<Record<string, unknown>>,
  ): Promise<void> {
    const baseBody = {
      name: policy.name || 'Acesso Autorizado (VM Control)',
      decision: 'allow' as const,
      include: nextInclude,
      ...(policy.exclude ? { exclude: policy.exclude } : {}),
      ...(policy.require ? { require: policy.require } : {}),
    };

    if (policy.reusable) {
      let accountErr: unknown = null;
      if (cfg.accountId) {
        try {
          await this.cfRequest(
            cfg,
            'PUT',
            `/accounts/${encodeURIComponent(cfg.accountId)}/access/policies/${encodeURIComponent(policy.id)}`,
            baseBody,
          );
          return;
        } catch (err) {
          accountErr = err;
          if (!this.isScopeFallbackError(err)) {
            throw err;
          }
        }
      }

      try {
        await this.cfRequest(
          cfg,
          'PUT',
          `${this.accessScopePrefix(cfg, scope)}/apps/${encodeURIComponent(appId)}/policies/${encodeURIComponent(policy.id)}`,
          {
            ...baseBody,
            precedence: policy.precedence ?? 1,
          },
        );
        return;
      } catch (fallbackErr) {
        const hint = `A política "${policy.name || 'Allow'}" é reutilizável no nível da Conta Cloudflare. Para alterá-la pelo painel, adicione "Account → Access: Apps and Policies → Edit" ao API Token na Cloudflare.`;
        if (this.isPermissionError(accountErr) || this.isPermissionError(fallbackErr)) {
          throw new AppError(502, 'COMMAND_FAILED', hint);
        }
        const rawMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        throw new AppError(502, 'COMMAND_FAILED', `${hint} (${rawMsg})`);
      }
    }

    await this.cfRequest(
      cfg,
      'PUT',
      `${this.accessScopePrefix(cfg, scope)}/apps/${encodeURIComponent(appId)}/policies/${encodeURIComponent(policy.id)}`,
      {
        ...baseBody,
        precedence: policy.precedence ?? 1,
      },
    );
  }

  private parseAccessPolicyRules(
    policies: Array<{
      decision?: string;
      include?: Array<Record<string, unknown>>;
    }>,
  ): { allowedEmails: string[]; allowedEmailDomains: string[] } {
    const emails = new Set<string>();
    const domains = new Set<string>();
    for (const pol of policies) {
      if (pol.decision && pol.decision !== 'allow') continue;
      for (const rule of pol.include ?? []) {
        const emailVal = (rule as { email?: { email?: string } }).email?.email;
        const domainVal = (rule as { email_domain?: { domain?: string } }).email_domain?.domain;
        if (emailVal) emails.add(emailVal.toLowerCase());
        if (domainVal) domains.add(domainVal.toLowerCase());
      }
    }
    return {
      allowedEmails: Array.from(emails).sort(),
      allowedEmailDomains: Array.from(domains).sort(),
    };
  }

  async listAccessApps(
    panelAud?: string,
    publicOrigin?: string,
  ): Promise<CloudflareAccessAppsResponse> {
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || (!cfg.accountId && !cfg.zoneId)) {
      return { configured: false, permissionError: null, apps: [] };
    }
    try {
      const mergedEntries = await this.fetchAllAccessAppsRaw(cfg);

      const selfHosted = mergedEntries.filter(
        ({ app }) =>
          !app.type ||
          app.type === 'self_hosted' ||
          this.isPanelAccessAppMatch(app, panelAud, publicOrigin),
      );
      const apps: CloudflareAccessApp[] = await Promise.all(
        selfHosted.slice(0, 25).map(async ({ app, scope }) => {
          let policies = app.policies ?? [];
          if (policies.length === 0) {
            try {
              policies = await this.fetchAccessAppPolicies(cfg, app.id, scope);
            } catch {
              policies = [];
            }
          }
          const { allowedEmails, allowedEmailDomains } = this.parseAccessPolicyRules(policies);
          const isCurrentPanel = this.isPanelAccessAppMatch(app, panelAud, publicOrigin);
          const hasReusablePolicy = policies.some((p) => Boolean(p.reusable));
          const displayDomain = app.domain || app.self_hosted_domains?.[0] || '';
          return {
            id: app.id,
            name: app.name || displayDomain || app.id,
            domain: displayDomain,
            type: app.type || 'self_hosted',
            sessionDuration: app.session_duration || '24h',
            allowedEmails,
            allowedEmailDomains,
            policyCount: policies.length,
            createdAt: app.created_at ?? null,
            scope,
            isCurrentPanel,
            hasReusablePolicy,
          };
        }),
      );

      return {
        configured: true,
        permissionError: null,
        apps: apps.sort((a, b) => {
          if (Boolean(a.isCurrentPanel) !== Boolean(b.isCurrentPanel)) {
            return a.isCurrentPanel ? -1 : 1;
          }
          return a.domain.localeCompare(b.domain);
        }),
      };
    } catch (err) {
      if (this.isPermissionError(err)) {
        return {
          configured: true,
          permissionError:
            'Permissão ausente no token da Cloudflare: adicione "Account → Access: Apps and Policies → Edit" (e/ou "Zone → Access: Apps and Policies → Edit") para gerenciar proteção SSO.',
          apps: [],
        };
      }
      throw err;
    }
  }

  async createOrUpdateAccessApp(
    body: UpsertCloudflareAccessAppBody,
    existingAppId?: string,
  ): Promise<CloudflareAccessApp> {
    const cfg = await this.requireConfig();
    const cleanDomain = this.normalizeAccessDomain(body.domain);
    const emails = Array.from(new Set(body.allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean)));
    const domains = Array.from(
      new Set(
        body.allowedEmailDomains
          .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
          .filter(Boolean),
      ),
    );
    if (emails.length === 0 && domains.length === 0) {
      throw new ValidationError('Informe ao menos um e-mail ou domínio de e-mail permitido na política Access.');
    }

    const includeRules: Array<Record<string, unknown>> = [
      ...emails.map((email) => ({ email: { email } })),
      ...domains.map((domain) => ({ email_domain: { domain } })),
    ];

    let appId = existingAppId;
    let resolvedScope: CfAccessScope | undefined;
    let existingAppRaw: RawCfAccessApp | null = null;

    if (!appId) {
      // Verifica se já existe app Access para esse domínio (em Account ou Zone) para evitar conflito 409
      const allExisting = await this.fetchAllAccessAppsRaw(cfg).catch(() => []);
      const match = allExisting.find(({ app }) => this.getAppDomains(app).includes(cleanDomain));
      if (match) {
        appId = match.app.id;
        resolvedScope = match.scope;
        existingAppRaw = match.app;
      }
    }

    if (appId) {
      const resolved = await this.resolveAccessAppById(cfg, appId, resolvedScope);
      if (resolved) {
        existingAppRaw = resolved.app;
        resolvedScope = resolved.scope;
      }
    }

    const isCreate = !appId;
    let activeScope: CfAccessScope = resolvedScope ?? 'account';
    let savedApp: RawCfAccessApp;

    if (appId) {
      const prevDomain = this.normalizeAccessDomain(existingAppRaw?.domain);
      const prevSession = existingAppRaw?.session_duration || '24h';
      const metadataChanged =
        !existingAppRaw ||
        (existingAppRaw.name ?? '').trim() !== body.name.trim() ||
        prevDomain !== cleanDomain ||
        prevSession !== body.sessionDuration;

      if (!metadataChanged && existingAppRaw) {
        savedApp = existingAppRaw;
      } else {
        const appPayload: Record<string, unknown> = {
          ...(existingAppRaw ?? {}),
          name: body.name.trim(),
          domain: cleanDomain,
          type: existingAppRaw?.type || 'self_hosted',
          session_duration: body.sessionDuration,
        };
        delete appPayload.id;
        delete appPayload.uid;
        delete appPayload.aud;
        delete appPayload.created_at;
        delete appPayload.updated_at;

        // Formata referências de políticas reutilizáveis ao atualizar metadados do app (sem enviar blocos expandidos)
        if (Array.isArray(existingAppRaw?.policies)) {
          const reusableRefs = existingAppRaw.policies
            .filter((p) => p?.id && p.reusable)
            .map((p) => ({
              id: p.id,
              ...(typeof p.precedence === 'number' ? { precedence: p.precedence } : {}),
            }));
          if (reusableRefs.length > 0) {
            appPayload.policies = reusableRefs;
          } else {
            delete appPayload.policies;
          }
        }

        if (prevDomain && prevDomain !== cleanDomain) {
          delete appPayload.destinations;
          if (Array.isArray(existingAppRaw?.self_hosted_domains)) {
            appPayload.self_hosted_domains = Array.from(
              new Set(
                existingAppRaw.self_hosted_domains.map((d) =>
                  this.normalizeAccessDomain(d) === prevDomain ? cleanDomain : d,
                ),
              ),
            );
          }
        }

        savedApp = await this.cfRequest<RawCfAccessApp>(
          cfg,
          'PUT',
          `${this.accessScopePrefix(cfg, activeScope)}/apps/${encodeURIComponent(appId)}`,
          appPayload,
        );
      }
    } else {
      const createPayload = {
        name: body.name.trim(),
        domain: cleanDomain,
        type: 'self_hosted',
        session_duration: body.sessionDuration,
      };
      try {
        savedApp = await this.cfRequest<RawCfAccessApp>(
          cfg,
          'POST',
          `${this.accessScopePrefix(cfg, 'account')}/apps`,
          createPayload,
        );
        activeScope = 'account';
      } catch (err) {
        if (this.isPermissionError(err) && cfg.zoneId) {
          savedApp = await this.cfRequest<RawCfAccessApp>(
            cfg,
            'POST',
            `${this.accessScopePrefix(cfg, 'zone')}/apps`,
            createPayload,
          );
          activeScope = 'zone';
        } else {
          throw err;
        }
      }
    }

    try {
      const existingPolicies = await this.fetchAccessAppPolicies(
        cfg,
        savedApp.id,
        activeScope,
        existingAppRaw?.policies,
      );

      const allowPolicy = existingPolicies.find((p) => p.decision === 'allow');
      const maxPrecedence = existingPolicies.reduce((m, p) => Math.max(m, p.precedence ?? 0), 0);

      if (allowPolicy) {
        // Preserva eventuais regras avançadas (ex: service_token, group, ip) na política existente
        const preservedNonEmailRules = (allowPolicy.include ?? []).filter((r) => {
          const rec = r as { email?: unknown; email_domain?: unknown };
          return !rec.email && !rec.email_domain;
        });
        await this.updateAllowPolicy(cfg, savedApp.id, activeScope, allowPolicy, [
          ...preservedNonEmailRules,
          ...includeRules,
        ]);
      } else {
        await this.cfRequest(
          cfg,
          'POST',
          `${this.accessScopePrefix(cfg, activeScope)}/apps/${encodeURIComponent(savedApp.id)}/policies`,
          {
            name: 'Acesso Autorizado (VM Control)',
            decision: 'allow',
            precedence: maxPrecedence + 1,
            include: includeRules,
          },
        );
      }

      return {
        id: savedApp.id,
        name: savedApp.name || body.name.trim(),
        domain: savedApp.domain || cleanDomain,
        type: savedApp.type || 'self_hosted',
        sessionDuration: savedApp.session_duration || body.sessionDuration,
        allowedEmails: emails,
        allowedEmailDomains: domains,
        policyCount: Math.max(1, existingPolicies.length),
        createdAt: savedApp.created_at ?? null,
        scope: activeScope,
        hasReusablePolicy: Boolean(allowPolicy?.reusable),
      };
    } catch (err) {
      // Evita deixar aplicativo Access órfão sem política (bloqueando todo tráfego)
      if (isCreate && savedApp.id) {
        await this.deleteAccessApp(savedApp.id, activeScope).catch(() => undefined);
      }
      throw err;
    }
  }

  private async findPanelAccessAppRaw(
    cfg: StoredCfConfig,
    panelAud?: string,
    publicOrigin?: string,
  ): Promise<{
    id: string;
    name: string;
    domain: string;
    aud?: string;
    scope: CfAccessScope;
    inlinePolicies?: RawCfAccessPolicy[];
  } | null> {
    const entries = await this.fetchAllAccessAppsRaw(cfg);
    const cleanAud = (panelAud ?? '').trim();
    const targetHost = this.extractOriginHostname(publicOrigin);

    const match =
      (cleanAud ? entries.find(({ app }) => app.aud && app.aud.trim() === cleanAud) : undefined) ??
      (targetHost
        ? entries.find(({ app }) => this.getAppDomains(app).includes(targetHost))
        : undefined);

    if (!match) return null;
    const displayDomain = match.app.domain || match.app.self_hosted_domains?.[0] || targetHost;
    return {
      id: match.app.id,
      name: match.app.name || displayDomain || match.app.id,
      domain: displayDomain,
      aud: match.app.aud,
      scope: match.scope,
      inlinePolicies: match.app.policies,
    };
  }

  async getPanelAccessSyncStatus(
    panelAud?: string,
    publicOrigin?: string,
  ): Promise<CloudflareAccessSyncStatus> {
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || (!cfg.accountId && !cfg.zoneId)) {
      return { configured: false, panelAppFound: false, appName: null, policyName: null };
    }
    try {
      const app = await this.findPanelAccessAppRaw(cfg, panelAud, publicOrigin);
      if (!app) {
        return { configured: true, panelAppFound: false, appName: null, policyName: null };
      }
      const policies =
        app.inlinePolicies && app.inlinePolicies.length > 0
          ? app.inlinePolicies
          : await this.fetchAccessAppPolicies(cfg, app.id, app.scope).catch(() => []);
      const allowPol = policies.find((p) => p.decision === 'allow');
      return {
        configured: true,
        panelAppFound: true,
        appName: app.name,
        policyName: allowPol?.name ?? null,
        scope: app.scope,
        reusablePolicy: Boolean(allowPol?.reusable),
      };
    } catch {
      return { configured: true, panelAppFound: false, appName: null, policyName: null };
    }
  }

  /**
   * Sincroniza e-mails da whitelist do painel diretamente na política Allow do aplicativo
   * Cloudflare Zero Trust Access que protege este painel (preservando regras não-email).
   */
  async syncPanelAccessEmails(opts: {
    panelAud?: string;
    publicOrigin?: string;
    addEmail?: string;
    removeEmail?: string;
    mergeEmails?: string[];
  }): Promise<CloudflareAccessSyncResult> {
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || (!cfg.accountId && !cfg.zoneId)) {
      return {
        attempted: false,
        synced: false,
        appName: null,
        policyName: null,
        message: 'API da Cloudflare não configurada (sincronize manualmente ou configure em Domínios & Cloudflare).',
      };
    }

    try {
      const app = await this.findPanelAccessAppRaw(cfg, opts.panelAud, opts.publicOrigin);
      if (!app) {
        return {
          attempted: true,
          synced: false,
          appName: null,
          policyName: null,
          message:
            'Aplicativo do painel não encontrado no Cloudflare Access (confira CF_ACCESS_AUD / PUBLIC_ORIGIN e permissões Access do token).',
        };
      }

      const policies = await this.fetchAccessAppPolicies(
        cfg,
        app.id,
        app.scope,
        app.inlinePolicies,
      );

      const allowPolicies = policies.filter((p) => p.decision === 'allow');

      // Remoção: limpa o e-mail de TODAS as políticas allow para não ficar brecha em política secundária
      if (opts.removeEmail) {
        const target = opts.removeEmail.trim().toLowerCase();
        let removedAny = false;
        let touchedPolicyName: string | null = allowPolicies[0]?.name ?? null;

        for (const pol of allowPolicies) {
          const curInclude = Array.isArray(pol.include) ? pol.include : [];
          const nextInclude = curInclude.filter((rule) => {
            const em = (rule as { email?: { email?: string } }).email?.email;
            return !em || em.trim().toLowerCase() !== target;
          });
          if (nextInclude.length !== curInclude.length) {
            if (nextInclude.length === 0) {
              // Nunca esvaziar a única regra de uma política Allow (Cloudflare rejeitaria ou bloquearia todos)
              return {
                attempted: true,
                synced: false,
                appName: app.name,
                policyName: pol.name ?? null,
                message: `Política "${pol.name || 'Allow'}" ficaria sem regras — remoção no Cloudflare Access ignorada por segurança.`,
              };
            }
            await this.updateAllowPolicy(cfg, app.id, app.scope, pol, nextInclude);
            removedAny = true;
            touchedPolicyName = pol.name ?? touchedPolicyName;
          }
        }

        return {
          attempted: true,
          synced: true,
          appName: app.name,
          policyName: touchedPolicyName,
          message: removedAny
            ? `E-mail ${target} removido também da política "${touchedPolicyName || 'Allow'}" no Cloudflare Access.`
            : `E-mail ${target} não constava na política do Cloudflare Access (já sincronizado).`,
        };
      }

      // Adição / Merge de e-mails na política Allow principal (preservando todas as regras existentes)
      const toAdd = Array.from(
        new Set(
          [...(opts.addEmail ? [opts.addEmail] : []), ...(opts.mergeEmails ?? [])]
            .map((e) => e.trim().toLowerCase())
            .filter(Boolean),
        ),
      );
      if (toAdd.length === 0) {
        return {
          attempted: true,
          synced: true,
          appName: app.name,
          policyName: allowPolicies[0]?.name ?? null,
          message: 'Nenhum e-mail para sincronizar.',
        };
      }

      const primary = allowPolicies[0];
      if (primary) {
        const curInclude = Array.isArray(primary.include) ? [...primary.include] : [];
        const existingEmails = new Set<string>();
        for (const rule of curInclude) {
          const em = (rule as { email?: { email?: string } }).email?.email;
          if (em) existingEmails.add(em.trim().toLowerCase());
        }
        let addedCount = 0;
        for (const em of toAdd) {
          if (!existingEmails.has(em)) {
            curInclude.push({ email: { email: em } });
            existingEmails.add(em);
            addedCount += 1;
          }
        }
        if (addedCount > 0) {
          await this.updateAllowPolicy(cfg, app.id, app.scope, primary, curInclude);
        }
        return {
          attempted: true,
          synced: true,
          appName: app.name,
          policyName: primary.name || 'Acesso Admin',
          message:
            addedCount > 0
              ? `Sincronizado no Cloudflare Access (${app.name} → "${primary.name || 'Acesso Admin'}"): +${addedCount} e-mail(s) liberado(s) para receber OTP.`
              : `Já sincronizado no Cloudflare Access (${app.name} → "${primary.name || 'Acesso Admin'}").`,
        };
      }

      // Se o app ainda não tinha política Allow, cria uma no mesmo escopo do app
      const maxPrecedence = policies.reduce((m, p) => Math.max(m, p.precedence ?? 0), 0);
      await this.cfRequest(
        cfg,
        'POST',
        `${this.accessScopePrefix(cfg, app.scope)}/apps/${encodeURIComponent(app.id)}/policies`,
        {
          name: 'Acesso Admin (VM Control)',
          decision: 'allow',
          precedence: maxPrecedence + 1,
          include: toAdd.map((email) => ({ email: { email } })),
        },
      );
      return {
        attempted: true,
        synced: true,
        appName: app.name,
        policyName: 'Acesso Admin (VM Control)',
        message: `Política Allow criada e ${toAdd.length} e-mail(s) sincronizado(s) no Cloudflare Access (${app.name}).`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao sincronizar com Cloudflare Access.';
      return {
        attempted: true,
        synced: false,
        appName: null,
        policyName: null,
        message: this.isPermissionError(err)
          ? 'Permissão "Account → Access: Apps and Policies → Edit" ausente no token da Cloudflare.'
          : msg,
      };
    }
  }

  async deleteAccessApp(appId: string, preferredScope?: CfAccessScope): Promise<void> {
    const cfg = await this.requireConfig();
    const order: CfAccessScope[] =
      preferredScope === 'zone' ? ['zone', 'account'] : ['account', 'zone'];
    let lastErr: unknown = null;

    for (const scope of order) {
      if (scope === 'account' && !cfg.accountId) continue;
      if (scope === 'zone' && !cfg.zoneId) continue;
      try {
        await this.cfRequest(
          cfg,
          'DELETE',
          `${this.accessScopePrefix(cfg, scope)}/apps/${encodeURIComponent(appId)}`,
        );
        return;
      } catch (err) {
        lastErr = err;
        if (!this.isScopeFallbackError(err)) {
          throw err;
        }
      }
    }
    if (lastErr) throw lastErr;
  }

  // --- FIREWALL / IP ACCESS RULES NA BORDA ---
  async listFirewallRules(): Promise<CloudflareFirewallRulesResponse> {
    const cfg = await this.getStored();
    if (!cfg || !cfg.apiToken || !cfg.zoneId) {
      return { configured: false, permissionError: null, rules: [] };
    }
    try {
      const raw = await this.cfRequest<
        Array<{
          id: string;
          mode?: string;
          configuration?: { target?: string; value?: string };
          notes?: string;
          created_on?: string;
        }>
      >(cfg, 'GET', `/zones/${encodeURIComponent(cfg.zoneId)}/firewall/access_rules/rules?per_page=100`);

      const rules: CloudflareFirewallRule[] = (raw ?? []).map((r) => ({
        id: r.id,
        mode: r.mode || 'block',
        target: r.configuration?.target || 'ip',
        value: r.configuration?.value || '',
        notes: r.notes || '',
        createdOn: r.created_on ?? null,
      }));
      return { configured: true, permissionError: null, rules };
    } catch (err) {
      if (this.isPermissionError(err)) {
        return {
          configured: true,
          permissionError:
            'Permissão ausente no token da Cloudflare: adicione "Zone → Firewall Services → Write" para gerenciar regras de IP na borda.',
          rules: [],
        };
      }
      throw err;
    }
  }

  async createFirewallRule(body: CreateCloudflareFirewallRuleBody): Promise<CloudflareFirewallRule> {
    const cfg = await this.requireConfig();
    const rawValue = body.value.trim();
    const value = body.target === 'country' ? rawValue.toUpperCase() : rawValue;
    let cfTarget: string = body.target;
    if (body.target === 'ip') {
      const ipVer = net.isIP(value);
      if (ipVer === 6) cfTarget = 'ip6';
      else if (ipVer !== 4) {
        throw new ValidationError('Informe um endereço IPv4 ou IPv6 válido.');
      }
    } else if (body.target === 'country' && !/^[A-Z]{2}$/.test(value)) {
      throw new ValidationError('Informe um código de país ISO-2 válido (ex: BR, US, NL).');
    }
    const created = await this.cfRequest<{
      id: string;
      mode?: string;
      configuration?: { target?: string; value?: string };
      notes?: string;
      created_on?: string;
    }>(cfg, 'POST', `/zones/${encodeURIComponent(cfg.zoneId)}/firewall/access_rules/rules`, {
      mode: body.mode,
      configuration: {
        target: cfTarget,
        value,
      },
      notes: body.notes.trim() || 'Criada via VM Control',
    });

    return {
      id: created.id,
      mode: created.mode || body.mode,
      target: created.configuration?.target || cfTarget,
      value: created.configuration?.value || value,
      notes: created.notes || body.notes,
      createdOn: created.created_on ?? null,
    };
  }

  async deleteFirewallRule(ruleId: string): Promise<void> {
    const cfg = await this.requireConfig();
    await this.cfRequest(
      cfg,
      'DELETE',
      `/zones/${encodeURIComponent(cfg.zoneId)}/firewall/access_rules/rules/${encodeURIComponent(ruleId)}`,
    );
  }
}
