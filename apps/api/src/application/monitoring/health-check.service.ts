import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import type {
  CreateHealthCheckBody,
  HealthCheckDiscoveredCandidate,
  HealthCheckDiscoverResponse,
  HealthCheckHistoryRange,
  HealthCheckHistoryResponse,
  HealthCheckListResponse,
  HealthCheckSample,
  HealthCheckTargetView,
  PublicStatusIncident,
  PublicStatusPageResponse,
  PublicStatusService,
  StatusPageConfig,
  StatusPageContext,
  StatusPagePublishBody,
  StatusPagePublishResult,
  UpdateHealthCheckBody,
  UpdateStatusPageConfigBody,
} from '@vmcontrol/shared';
import { DbUnavailableError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import {
  assertSafeHealthCheckUrl,
  assertSafeResolvedUrl,
} from '../../domain/policies/url-policy.js';
import { HealthCheckTargetModel } from '../../infrastructure/database/models/health-check-target.model.js';
import { PanelSettingModel } from '../../infrastructure/database/models/panel-setting.model.js';
import { ServiceHealthModel } from '../../infrastructure/database/models/service-health.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import type { K8sConfigNetworkService } from '../k8s/k8s-config-network.service.js';
import type { CloudflareApiService } from './cloudflare-api.service.js';
import type { CloudflareMonitorService } from './cloudflare.service.js';

interface TargetRecord {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  publicVisible: boolean;
}

export interface HealthCheckDiscoveryDeps {
  publicOrigin?: string;
  listenHost?: string;
  listenPort?: number;
  cloudflareApi?: CloudflareApiService;
  cloudflareMonitor?: CloudflareMonitorService;
  k8sConfigNet?: K8sConfigNetworkService;
  vault?: EncryptedSettingsService;
}

const STATUS_PAGE_VAULT_KEY = 'monitoring.statusPage.v1';
const SAFE_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const DEFAULT_STATUS_PAGE_CONFIG: StatusPageConfig = {
  enabled: false,
  publicHost: null,
  title: 'Status dos Serviços',
  subtitle: 'Monitoramento contínuo de disponibilidade e latência.',
  customMessage: null,
  showIncidentHistory: true,
  showServiceHosts: false,
};

export function extractOriginHost(rawOrigin?: string): string | null {
  if (!rawOrigin?.trim()) return null;
  try {
    return new URL(rawOrigin.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function normalizeStatusPublicHost(
  raw: string | null | undefined,
  adminHost: string | null,
): string | null {
  if (!raw || !raw.trim()) return null;
  let cleaned = raw.trim().toLowerCase();
  cleaned = cleaned.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
  if (!cleaned) return null;
  if (cleaned.includes(':') || cleaned.includes('*') || cleaned.includes('/')) {
    throw new ValidationError(
      'Informe apenas o domínio/subdomínio sem porta, caminho ou wildcard (ex.: status.seudominio.com).',
    );
  }
  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.local') ||
    cleaned.endsWith('.localhost') ||
    net.isIP(cleaned) !== 0
  ) {
    throw new ValidationError(
      'O domínio da Status Page deve ser um hostname público válido (não localhost nem IP).',
    );
  }
  if (cleaned.length > 253 || !SAFE_HOSTNAME_RE.test(cleaned)) {
    throw new ValidationError('Formato de domínio inválido (ex.: status.seudominio.com).');
  }
  if (adminHost && cleaned === adminHost.toLowerCase()) {
    throw new ValidationError(
      'O domínio público da Status Page deve ser um subdomínio exclusivo (ex.: status.seudominio.com), diferente do domínio administrativo do painel.',
    );
  }
  return cleaned;
}

function buildInitialDefaultTargets(publicOrigin?: string): Array<Omit<TargetRecord, 'id'>> {
  if (!publicOrigin?.trim()) return [];
  try {
    const parsed = assertSafeHealthCheckUrl(publicOrigin.trim());
    const normalized = parsed.toString().replace(/\/$/, '');
    return [{ name: 'Painel VM', url: normalized, enabled: true, publicVisible: false }];
  } catch {
    // Em dev (localhost/IP privado), inicia sem alvos externos chumbados
    return [];
  }
}

const MAX_MEMORY_SAMPLES_PER_TARGET = 48;
const LIST_CACHE_TTL_MS = 20_000;
const PUBLIC_STATUS_CACHE_TTL_MS = 15_000;
const TLS_CACHE_TTL_MS = 60 * 60 * 1000;

interface TlsProbeCacheEntry {
  checkedAtMs: number;
  tlsDaysRemaining: number | null;
  tlsExpiresAt: string | null;
  tlsIssuer: string | null;
}

const HC_RANGE_MS: Record<HealthCheckHistoryRange, number> = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

function downsampleSamples(items: HealthCheckSample[], maxPoints: number): HealthCheckSample[] {
  if (items.length <= maxPoints) return items;
  const out: HealthCheckSample[] = [];
  const step = (items.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const sample = items[Math.round(i * step)];
    if (sample) out.push(sample);
  }
  return out;
}

export class HealthCheckService {
  private readonly initialDefaults: ReadonlyArray<Omit<TargetRecord, 'id'>>;
  private readonly memoryTargets: TargetRecord[];
  private readonly memorySamples = new Map<string, HealthCheckSample[]>();
  private readonly tlsCache = new Map<string, TlsProbeCacheEntry>();
  private maintenanceProvider: (() => { reason: string; endsAt: string } | null) | null = null;
  private cachedList: { tsMs: number; value: HealthCheckListResponse } | null = null;
  private cachedPublicStatus: { tsMs: number; value: PublicStatusPageResponse } | null = null;
  private memoryStatusPageConfig: StatusPageConfig = { ...DEFAULT_STATUS_PAGE_CONFIG };
  private timer: NodeJS.Timeout | null = null;
  private seededChecked = false;

  setMaintenanceProvider(fn: () => { reason: string; endsAt: string } | null): void {
    this.maintenanceProvider = fn;
    this.cachedPublicStatus = null;
  }

  invalidatePublicStatusCache(): void {
    this.cachedPublicStatus = null;
  }

  private invalidateListCache(): void {
    this.cachedList = null;
    this.cachedPublicStatus = null;
  }

  resetAfterDatabaseChange(): void {
    this.seededChecked = false;
    this.cachedList = null;
    this.cachedPublicStatus = null;
    void this.hydrateStatusPageConfig();
  }

  constructor(
    private readonly mongo: MongoManager,
    private readonly intervalMs = 60_000,
    private readonly discovery: HealthCheckDiscoveryDeps = {},
  ) {
    this.initialDefaults = buildInitialDefaultTargets(discovery.publicOrigin);
    this.memoryTargets = this.initialDefaults.map((t) => ({
      ...t,
      id: crypto.randomUUID(),
    }));
  }

  async start(): Promise<void> {
    if (this.timer) return;
    await this.hydrateStatusPageConfig();
    await this.ensureDefaultTargetsInMongo();
    void this.runAllChecks().catch(() => undefined);
    this.timer = setInterval(() => {
      void this.runAllChecks().catch(() => undefined);
    }, this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async ensureDefaultTargetsInMongo(): Promise<void> {
    if (!this.mongo.isConnected() || this.seededChecked) return;
    try {
      const settings = await PanelSettingModel.findOne({ key: 'global' }).lean();
      if (settings?.healthChecksSeeded) {
        this.seededChecked = true;
        return;
      }
      const count = await HealthCheckTargetModel.countDocuments();
      if (count === 0 && this.initialDefaults.length > 0) {
        await HealthCheckTargetModel.insertMany(this.initialDefaults);
      }
      await PanelSettingModel.findOneAndUpdate(
        { key: 'global' },
        { $set: { healthChecksSeeded: true } },
        { upsert: true },
      );
      this.seededChecked = true;
    } catch {
      // Ignora erro de seed transitório
    }
  }

  private async getTargets(): Promise<{ source: 'mongodb' | 'memory'; targets: TargetRecord[] }> {
    if (this.mongo.isConnected()) {
      try {
        await this.ensureDefaultTargetsInMongo();
        const docs = await HealthCheckTargetModel.find().sort({ createdAt: 1 }).lean();
        return {
          source: 'mongodb',
          targets: docs.map((d) => ({
            id: String(d._id),
            name: d.name,
            url: d.url,
            enabled: d.enabled,
            publicVisible: Boolean(d.publicVisible),
          })),
        };
      } catch {
        // Fallback para memória
      }
    }
    return { source: 'memory', targets: [...this.memoryTargets] };
  }

  async discoverCandidates(): Promise<HealthCheckDiscoverResponse> {
    const { targets } = await this.getTargets();
    const existingUrls = new Set(targets.map((t) => t.url.replace(/\/+$/, '').toLowerCase()));
    const byUrl = new Map<string, HealthCheckDiscoveredCandidate>();

    const addCandidate = (
      name: string,
      rawUrl: string,
      source: HealthCheckDiscoveredCandidate['source'],
    ) => {
      try {
        const parsed = assertSafeHealthCheckUrl(rawUrl.trim());
        const normalized = parsed.toString().replace(/\/+$/, '');
        const key = normalized.toLowerCase();
        if (byUrl.has(key)) return;
        byUrl.set(key, {
          name: name.trim().slice(0, 80) || parsed.hostname,
          url: normalized,
          source,
          alreadyExists: existingUrls.has(key),
        });
      } catch {
        // Ignora localhost, wildcards ou IPs privados
      }
    };

    if (this.discovery.publicOrigin) {
      addCandidate('Painel VM', this.discovery.publicOrigin, 'public-origin');
    }

    if (this.discovery.cloudflareApi) {
      try {
        const cfRoutes = await this.discovery.cloudflareApi.getTunnelRoutes();
        if (cfRoutes.configured) {
          for (const route of cfRoutes.routes) {
            if (!route.hostname || route.hostname.includes('*')) continue;
            const pathPart = route.path && route.path.startsWith('/') ? route.path : '';
            const label = route.hostname.split('.')[0] || route.hostname;
            addCandidate(
              `${label} (Cloudflare)`,
              `https://${route.hostname}${pathPart}`,
              'cloudflare-tunnel',
            );
          }
        }
      } catch {
        // Cloudflare API indisponível — segue para K8s Ingresses
      }
    }

    if (this.discovery.k8sConfigNet) {
      try {
        const ingresses = await this.discovery.k8sConfigNet.listIngresses();
        for (const ing of ingresses) {
          for (const host of ing.hosts) {
            if (!host || host.includes('*')) continue;
            addCandidate(`${ing.namespace}/${ing.name}`, `https://${host}`, 'k8s-ingress');
          }
        }
      } catch {
        // K8s indisponível — ignora
      }
    }

    return {
      candidates: Array.from(byUrl.values()),
    };
  }

  async createTarget(body: CreateHealthCheckBody): Promise<HealthCheckTargetView> {
    const parsedUrl = assertSafeHealthCheckUrl(body.url);
    const normalizedUrl = parsedUrl.toString().replace(/\/$/, '');

    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('MongoDB Atlas desconectado — não foi possível salvar o health-check.');
    }

    try {
      const created = await HealthCheckTargetModel.create({
        name: body.name,
        url: normalizedUrl,
        enabled: body.enabled,
        publicVisible: Boolean(body.publicVisible),
      });
      const [sample, tlsInfo] = await Promise.all([
        this.probeUrl(normalizedUrl),
        this.ensureTlsInfo(normalizedUrl, true),
      ]);
      await this.persistSample(normalizedUrl, sample);
      this.invalidateListCache();
      return {
        id: String(created._id),
        name: created.name,
        url: created.url,
        enabled: created.enabled,
        publicVisible: Boolean(created.publicVisible),
        latest: sample,
        uptime24hPercent: sample.ok ? 100 : 0,
        avgLatencyMs: sample.latencyMs,
        tlsDaysRemaining: tlsInfo?.tlsDaysRemaining ?? null,
        tlsExpiresAt: tlsInfo?.tlsExpiresAt ?? null,
        tlsIssuer: tlsInfo?.tlsIssuer ?? null,
        history: [sample],
      };
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new ValidationError('Esta URL já está cadastrada nos health-checks.');
      }
      throw err;
    }
  }

  private isCheckingAll = false;

  async updateTarget(id: string, body: UpdateHealthCheckBody): Promise<HealthCheckTargetView> {
    if (this.mongo.isConnected()) {
      if (!/^[a-f\d]{24}$/i.test(id)) {
        throw new ValidationError('ID de health-check inválido.');
      }
      const update: Partial<{ name: string; enabled: boolean; publicVisible: boolean }> = {};
      if (body.name !== undefined) update.name = body.name.trim();
      if (body.enabled !== undefined) update.enabled = body.enabled;
      if (body.publicVisible !== undefined) update.publicVisible = body.publicVisible;

      const updated = await HealthCheckTargetModel.findByIdAndUpdate(
        id,
        { $set: update },
        { new: true },
      ).lean();
      if (!updated) {
        throw new NotFoundError('Alvo de health-check não encontrado.');
      }
      this.invalidateListCache();
      const list = await this.listWithStatus(true);
      const view = list.targets.find((t) => t.id === id);
      if (view) return view;
      return {
        id: String(updated._id),
        name: updated.name,
        url: updated.url,
        enabled: updated.enabled,
        publicVisible: Boolean(updated.publicVisible),
        latest: null,
        uptime24hPercent: null,
        avgLatencyMs: null,
        history: [],
      };
    }

    const mem = this.memoryTargets.find((t) => t.id === id);
    if (!mem) {
      throw new NotFoundError('Alvo de health-check não encontrado.');
    }
    if (body.name !== undefined) mem.name = body.name.trim();
    if (body.enabled !== undefined) mem.enabled = body.enabled;
    if (body.publicVisible !== undefined) mem.publicVisible = body.publicVisible;
    this.invalidateListCache();
    const list = await this.listWithStatus(true);
    const view = list.targets.find((t) => t.id === id);
    if (!view) {
      throw new NotFoundError('Alvo de health-check não encontrado.');
    }
    return view;
  }

  async getStatusPageConfig(): Promise<StatusPageConfig> {
    const adminHost = extractOriginHost(this.discovery.publicOrigin);
    if (this.discovery.vault) {
      const stored = await this.discovery.vault.getSecret<Partial<StatusPageConfig> | null>(
        STATUS_PAGE_VAULT_KEY,
        null,
      );
      if (stored && typeof stored === 'object') {
        let safeHost: string | null = null;
        if (typeof stored.publicHost === 'string' && stored.publicHost.trim()) {
          try {
            safeHost = normalizeStatusPublicHost(stored.publicHost, adminHost);
          } catch {
            safeHost = null;
          }
        }
        const cfg: StatusPageConfig = {
          enabled: Boolean(stored.enabled),
          publicHost: safeHost,
          title:
            typeof stored.title === 'string' && stored.title.trim()
              ? stored.title.trim().slice(0, 80)
              : DEFAULT_STATUS_PAGE_CONFIG.title,
          subtitle:
            typeof stored.subtitle === 'string'
              ? stored.subtitle.trim().slice(0, 180)
              : DEFAULT_STATUS_PAGE_CONFIG.subtitle,
          customMessage:
            typeof stored.customMessage === 'string' && stored.customMessage.trim()
              ? stored.customMessage.trim().slice(0, 300)
              : null,
          showIncidentHistory:
            stored.showIncidentHistory !== undefined
              ? Boolean(stored.showIncidentHistory)
              : DEFAULT_STATUS_PAGE_CONFIG.showIncidentHistory,
          showServiceHosts:
            stored.showServiceHosts !== undefined
              ? Boolean(stored.showServiceHosts)
              : DEFAULT_STATUS_PAGE_CONFIG.showServiceHosts,
        };
        this.memoryStatusPageConfig = cfg;
        return cfg;
      }
    }
    return { ...this.memoryStatusPageConfig };
  }

  async hydrateStatusPageConfig(): Promise<void> {
    await this.getStatusPageConfig().catch(() => undefined);
  }

  getCachedPublicHost(): string | null {
    return this.memoryStatusPageConfig.publicHost;
  }

  async updateStatusPageConfig(body: UpdateStatusPageConfigBody): Promise<StatusPageConfig> {
    const current = await this.getStatusPageConfig();
    const adminHost = extractOriginHost(this.discovery.publicOrigin);
    const nextPublicHost =
      body.publicHost !== undefined
        ? normalizeStatusPublicHost(body.publicHost, adminHost)
        : current.publicHost;

    const next: StatusPageConfig = {
      enabled: body.enabled ?? current.enabled,
      publicHost: nextPublicHost,
      title: body.title !== undefined ? body.title.trim() : current.title,
      subtitle: body.subtitle !== undefined ? body.subtitle.trim() : current.subtitle,
      customMessage:
        body.customMessage !== undefined
          ? body.customMessage && body.customMessage.trim()
            ? body.customMessage.trim()
            : null
          : current.customMessage,
      showIncidentHistory: body.showIncidentHistory ?? current.showIncidentHistory,
      showServiceHosts: body.showServiceHosts ?? current.showServiceHosts,
    };
    this.memoryStatusPageConfig = next;
    if (this.discovery.vault) {
      await this.discovery.vault.setSecret(STATUS_PAGE_VAULT_KEY, next);
    }
    this.cachedPublicStatus = null;
    return next;
  }

  private async resolveTunnelServiceTarget(): Promise<string> {
    const port = this.discovery.listenPort ?? 3005;
    const rawHost = (this.discovery.listenHost ?? '127.0.0.1').trim();
    const isDirectIp =
      net.isIP(rawHost) === 4 && rawHost !== '0.0.0.0' && rawHost !== '127.0.0.1';

    let mode: 'k3s' | 'systemd' | 'unavailable' = 'unavailable';
    if (this.discovery.cloudflareMonitor) {
      try {
        const st = await this.discovery.cloudflareMonitor.getStatus();
        mode = st.mode;
      } catch {
        mode = 'unavailable';
      }
    }

    if (mode === 'k3s') {
      if (this.discovery.k8sConfigNet) {
        try {
          const services = await this.discovery.k8sConfigNet.listServices();
          const panelSvc = services.find(
            (s) =>
              s.name.toLowerCase().includes('vmcontrol') &&
              (s.namespace === 'tools' || s.namespace === 'default'),
          );
          if (panelSvc) {
            const firstPort = panelSvc.ports[0]?.port ?? 80;
            return `http://${panelSvc.name}.${panelSvc.namespace}.svc.cluster.local:${firstPort}`;
          }
        } catch {
          // fallback para IP direto da VM
        }
      }
      if (isDirectIp) {
        return `http://${rawHost}:${port}`;
      }
    }

    const effectiveHost = rawHost === '0.0.0.0' ? '127.0.0.1' : rawHost;
    return `http://${effectiveHost}:${port}`;
  }

  async getStatusPageContext(): Promise<StatusPageContext> {
    const [config, cfPublic, tunnelServicePreview] = await Promise.all([
      this.getStatusPageConfig(),
      this.discovery.cloudflareApi
        ? this.discovery.cloudflareApi.getPublicConfig().catch(() => null)
        : Promise.resolve(null),
      this.resolveTunnelServiceTarget(),
    ]);

    const adminHost = extractOriginHost(this.discovery.publicOrigin);
    const cfZone = cfPublic?.configured && cfPublic.zoneName.trim() ? cfPublic.zoneName.trim().toLowerCase() : null;

    let suggestedBaseDomain: string | null = cfZone;
    if (!suggestedBaseDomain && adminHost && !adminHost.endsWith('.local') && adminHost !== 'localhost' && net.isIP(adminHost) === 0) {
      suggestedBaseDomain = adminHost.replace(/^(www|painel|panel|admin)\./i, '');
    }

    let suggestedStatusHost: string | null = null;
    if (suggestedBaseDomain) {
      const candidate = suggestedBaseDomain.startsWith('status.')
        ? suggestedBaseDomain
        : `status.${suggestedBaseDomain}`;
      if (!adminHost || candidate !== adminHost) {
        suggestedStatusHost = candidate;
      }
    }

    return {
      config,
      cloudflareConfigured: Boolean(cfPublic?.configured),
      suggestedBaseDomain,
      suggestedStatusHost,
      adminHost,
      localListenPort: this.discovery.listenPort ?? 3005,
      tunnelServicePreview,
    };
  }

  async publishStatusPageCloudflare(
    body: StatusPagePublishBody,
  ): Promise<StatusPagePublishResult> {
    if (!this.discovery.cloudflareApi) {
      throw new ValidationError('Integração Cloudflare API não disponível neste servidor.');
    }
    const adminHost = extractOriginHost(this.discovery.publicOrigin);
    const hostname = normalizeStatusPublicHost(body.hostname, adminHost);
    if (!hostname) {
      throw new ValidationError('Informe um subdomínio válido para publicar a Status Page.');
    }

    const tunnelService = await this.resolveTunnelServiceTarget();
    const published = await this.discovery.cloudflareApi.publishAppRoute({
      hostname,
      service: tunnelService,
      createDnsCname: body.createDnsCname,
    });

    const config = await this.updateStatusPageConfig({
      enabled: true,
      publicHost: hostname,
    });

    return {
      ok: true,
      hostname,
      publicUrl: `https://${hostname}`,
      tunnelService,
      dnsCreated: published.dnsCreated,
      dnsMessage: published.dnsMessage,
      config,
    };
  }

  async unpublishStatusPageCloudflare(): Promise<{
    ok: boolean;
    message: string;
    config: StatusPageConfig;
  }> {
    const current = await this.getStatusPageConfig();
    let message = 'Subdomínio dedicado removido da configuração.';

    if (current.publicHost && this.discovery.cloudflareApi) {
      try {
        const res = await this.discovery.cloudflareApi.unpublishAppRoute(current.publicHost, true);
        message = res.message;
      } catch (err) {
        message =
          err instanceof Error
            ? `Subdomínio desvinculado no painel (aviso Cloudflare: ${err.message})`
            : message;
      }
    }

    const config = await this.updateStatusPageConfig({ publicHost: null });
    return { ok: true, message, config };
  }

  async getPublicStatusPage(forceRefresh = false): Promise<PublicStatusPageResponse> {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.cachedPublicStatus &&
      now - this.cachedPublicStatus.tsMs < PUBLIC_STATUS_CACHE_TTL_MS
    ) {
      return this.cachedPublicStatus.value;
    }

    const config = await this.getStatusPageConfig();
    const generatedAt = new Date(now).toISOString();
    if (!config.enabled) {
      const disabledResp: PublicStatusPageResponse = {
        enabled: false,
        title: config.title,
        subtitle: config.subtitle,
        customMessage: null,
        overallStatus: 'unknown',
        generatedAt,
        services: [],
        incidents: [],
      };
      this.cachedPublicStatus = { tsMs: now, value: disabledResp };
      return disabledResp;
    }

    const list = await this.listWithStatus(forceRefresh);
    const visibleTargets = list.targets.filter((t) => t.enabled && t.publicVisible);

    // Agrega SLA 7d em uma única query para todos os alvos públicos
    const sla7dByUrl = new Map<string, number>();
    if (this.mongo.isConnected() && visibleTargets.length > 0) {
      try {
        const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000);
        const agg7d = await ServiceHealthModel.aggregate<{
          _id: string;
          total: number;
          okCount: number;
        }>([
          {
            $match: {
              'meta.kind': 'http',
              'meta.target': { $in: visibleTargets.map((t) => t.url) },
              ts: { $gte: since7d },
            },
          },
          {
            $group: {
              _id: '$meta.target',
              total: { $sum: 1 },
              okCount: { $sum: { $cond: ['$ok', 1, 0] } },
            },
          },
        ]);
        for (const row of agg7d) {
          if (row.total > 0) {
            sla7dByUrl.set(row._id, Number(((row.okCount / row.total) * 100).toFixed(2)));
          }
        }
      } catch {
        // fallback para uptime24hPercent
      }
    }

    const services: PublicStatusService[] = visibleTargets.map((target) => {
      let displayHost: string | null = null;
      if (config.showServiceHosts) {
        try {
          displayHost = new URL(target.url).host;
        } catch {
          displayHost = null;
        }
      }

      let status: PublicStatusService['status'] = 'unknown';
      if (target.latest) {
        if (!target.latest.ok) {
          status = 'down';
        } else if (target.latest.latencyMs >= 3000) {
          status = 'degraded';
        } else {
          status = 'operational';
        }
      }

      return {
        id: target.id,
        name: target.name,
        displayHost,
        status,
        latencyMs: target.latest?.latencyMs ?? null,
        uptime24hPercent: target.uptime24hPercent,
        sla7dPercent: sla7dByUrl.get(target.url) ?? target.uptime24hPercent,
        bars: target.history.slice(-30).map((s) => ({
          ts: s.ts,
          ok: s.ok,
          latencyMs: s.latencyMs,
        })),
      };
    });

    const incidents: PublicStatusIncident[] = [];
    if (config.showIncidentHistory) {
      for (const target of visibleTargets) {
        const failed = target.history.filter((s) => !s.ok).slice(-5);
        for (const sample of failed) {
          incidents.push({
            serviceName: target.name,
            ts: sample.ts,
            statusCode: sample.statusCode,
            summary:
              sample.statusCode && sample.statusCode >= 400
                ? `Resposta HTTP ${sample.statusCode}`
                : 'Serviço indisponível ou timeout',
          });
        }
      }
      incidents.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
    }

    let overallStatus: PublicStatusPageResponse['overallStatus'] = 'unknown';
    if (services.length > 0) {
      const hasDown = services.some((s) => s.status === 'down');
      const hasDegraded = services.some((s) => s.status === 'degraded');
      const hasKnown = services.some((s) => s.status !== 'unknown');
      if (hasDown) overallStatus = 'outage';
      else if (hasDegraded) overallStatus = 'degraded';
      else if (hasKnown) overallStatus = 'operational';
    }

    const result: PublicStatusPageResponse = {
      enabled: true,
      title: config.title,
      subtitle: config.subtitle,
      customMessage: config.customMessage,
      activeMaintenance: this.maintenanceProvider?.() ?? null,
      overallStatus,
      generatedAt,
      services,
      incidents: incidents.slice(0, 12),
    };
    this.cachedPublicStatus = { tsMs: now, value: result };
    return result;
  }

  async exportTargetsForTransfer(): Promise<
    Array<{ name: string; url: string; enabled: boolean; publicVisible: boolean }>
  > {
    const { targets } = await this.getTargets();
    return targets.map((t) => ({
      name: t.name,
      url: t.url,
      enabled: t.enabled,
      publicVisible: t.publicVisible,
    }));
  }

  async importTargetsFromTransfer(
    items: Array<{ name: string; url: string; enabled: boolean; publicVisible?: boolean }>,
  ): Promise<{ imported: number; updated: number; skipped: number }> {
    let imported = 0;
    let updated = 0;
    let skipped = 0;
    for (const item of items) {
      let normalizedUrl: string;
      try {
        normalizedUrl = assertSafeHealthCheckUrl(item.url).toString().replace(/\/$/, '');
      } catch {
        skipped += 1;
        continue;
      }
      if (this.mongo.isConnected()) {
        const existing = await HealthCheckTargetModel.findOne({ url: normalizedUrl });
        if (existing) {
          existing.name = item.name.trim().slice(0, 80) || existing.name;
          existing.enabled = Boolean(item.enabled);
          if (item.publicVisible !== undefined) existing.publicVisible = Boolean(item.publicVisible);
          await existing.save();
          updated += 1;
        } else {
          await HealthCheckTargetModel.create({
            name: item.name.trim().slice(0, 80),
            url: normalizedUrl,
            enabled: Boolean(item.enabled),
            publicVisible: Boolean(item.publicVisible),
          });
          imported += 1;
        }
      } else {
        const existing = this.memoryTargets.find((t) => t.url === normalizedUrl);
        if (existing) {
          existing.name = item.name.trim().slice(0, 80) || existing.name;
          existing.enabled = Boolean(item.enabled);
          if (item.publicVisible !== undefined) existing.publicVisible = Boolean(item.publicVisible);
          updated += 1;
        } else {
          this.memoryTargets.push({
            id: crypto.randomUUID(),
            name: item.name.trim().slice(0, 80),
            url: normalizedUrl,
            enabled: Boolean(item.enabled),
            publicVisible: Boolean(item.publicVisible),
          });
          imported += 1;
        }
      }
    }
    this.invalidateListCache();
    return { imported, updated, skipped };
  }

  async deleteTarget(id: string): Promise<void> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('MongoDB Atlas desconectado.');
    }
    if (!/^[a-f\d]{24}$/i.test(id)) {
      throw new ValidationError('ID de health-check inválido.');
    }
    const deleted = await HealthCheckTargetModel.findByIdAndDelete(id);
    if (!deleted) {
      throw new NotFoundError('Alvo de health-check não encontrado.');
    }
    this.memorySamples.delete(deleted.url);
    this.tlsCache.delete(deleted.url);
    this.invalidateListCache();
  }

  async runAllChecks(): Promise<void> {
    if (this.isCheckingAll) return;
    this.isCheckingAll = true;
    try {
      const { targets } = await this.getTargets();
      await Promise.all(
        targets
          .filter((t) => t.enabled)
          .map(async (target) => {
            const [sample] = await Promise.all([
              this.probeUrl(target.url),
              this.ensureTlsInfo(target.url, false),
            ]);
            await this.persistSample(target.url, sample);
          }),
      );
      this.invalidateListCache();
    } finally {
      this.isCheckingAll = false;
    }
  }

  async listWithStatus(forceRefresh = false): Promise<HealthCheckListResponse> {
    const now = Date.now();
    if (!forceRefresh && this.cachedList && now - this.cachedList.tsMs < LIST_CACHE_TTL_MS) {
      return this.cachedList.value;
    }

    const { source, targets } = await this.getTargets();
    const since24h = new Date(now - 24 * 60 * 60 * 1000);

    // Agregação única no MongoDB para todos os alvos (elimina N+1 de 1.440 docs por alvo a cada 30s)
    const mongoStatsByUrl = new Map<
      string,
      { total: number; okCount: number; avgLatencyMs: number; recent: HealthCheckSample[] }
    >();

    if (this.mongo.isConnected() && targets.length > 0) {
      try {
        const urls = targets.map((t) => t.url);
        const agg = await ServiceHealthModel.aggregate<{
          _id: string;
          total: number;
          okCount: number;
          avgLatencyMs: number;
          recent: Array<{
            ts: Date;
            ok: boolean;
            statusCode: number | null;
            latencyMs: number;
            error?: string;
          }>;
        }>([
          {
            $match: {
              'meta.kind': 'http',
              'meta.target': { $in: urls },
              ts: { $gte: since24h },
            },
          },
          { $sort: { ts: -1 } },
          {
            $group: {
              _id: '$meta.target',
              total: { $sum: 1 },
              okCount: { $sum: { $cond: ['$ok', 1, 0] } },
              avgLatencyMs: { $avg: '$latencyMs' },
              recent: {
                $push: {
                  ts: '$ts',
                  ok: '$ok',
                  statusCode: '$statusCode',
                  latencyMs: '$latencyMs',
                  error: '$error',
                },
              },
            },
          },
          {
            $project: {
              total: 1,
              okCount: 1,
              avgLatencyMs: 1,
              recent: { $slice: ['$recent', 30] },
            },
          },
        ]);

        for (const row of agg) {
          mongoStatsByUrl.set(row._id, {
            total: row.total,
            okCount: row.okCount,
            avgLatencyMs: Math.round(row.avgLatencyMs ?? 0),
            recent: row.recent
              .slice()
              .reverse()
              .map((d) => ({
                ts: new Date(d.ts).toISOString(),
                ok: d.ok,
                statusCode: d.statusCode ?? null,
                latencyMs: d.latencyMs,
                error: d.error ?? null,
              })),
          });
        }
      } catch {
        // Fallback silencioso para amostras em memória
      }
    }

    const views: HealthCheckTargetView[] = targets.map((target) => {
      const tlsInfo = this.tlsCache.get(target.url);
      const mongoStat = mongoStatsByUrl.get(target.url);
      if (mongoStat && mongoStat.total > 0) {
        const history = mongoStat.recent;
        const latest = history.length > 0 ? history[history.length - 1]! : null;
        return {
          id: target.id,
          name: target.name,
          url: target.url,
          enabled: target.enabled,
          publicVisible: target.publicVisible,
          latest,
          uptime24hPercent: Number(((mongoStat.okCount / mongoStat.total) * 100).toFixed(1)),
          avgLatencyMs: mongoStat.avgLatencyMs,
          tlsDaysRemaining: tlsInfo?.tlsDaysRemaining ?? null,
          tlsExpiresAt: tlsInfo?.tlsExpiresAt ?? null,
          tlsIssuer: tlsInfo?.tlsIssuer ?? null,
          history,
        };
      }

      const history = this.memorySamples.get(target.url) ?? [];
      const latest = history.length > 0 ? history[history.length - 1]! : null;
      const okCount = history.filter((h) => h.ok).length;
      const uptime24hPercent =
        history.length > 0 ? Number(((okCount / history.length) * 100).toFixed(1)) : null;
      const avgLatencyMs =
        history.length > 0
          ? Math.round(history.reduce((sum, h) => sum + h.latencyMs, 0) / history.length)
          : null;

      return {
        id: target.id,
        name: target.name,
        url: target.url,
        enabled: target.enabled,
        publicVisible: target.publicVisible,
        latest,
        uptime24hPercent,
        avgLatencyMs,
        tlsDaysRemaining: tlsInfo?.tlsDaysRemaining ?? null,
        tlsExpiresAt: tlsInfo?.tlsExpiresAt ?? null,
        tlsIssuer: tlsInfo?.tlsIssuer ?? null,
        history: history.slice(-30),
      };
    });

    const response: HealthCheckListResponse = { source, targets: views };
    this.cachedList = { tsMs: now, value: response };
    return response;
  }

  async getTargetHistory(
    id: string,
    range: HealthCheckHistoryRange = '24h',
  ): Promise<HealthCheckHistoryResponse> {
    const { source, targets } = await this.getTargets();
    const target = targets.find((t) => t.id === id);
    if (!target) {
      throw new NotFoundError('Alvo de health-check não encontrado.');
    }

    const rangeMs = HC_RANGE_MS[range];
    const sinceMs = Date.now() - rangeMs;
    const sinceDate = new Date(sinceMs);

    if (this.mongo.isConnected()) {
      try {
        if (range === '24h') {
          const docs = await ServiceHealthModel.find({
            'meta.target': target.url,
            'meta.kind': 'http',
            ts: { $gte: sinceDate },
          })
            .sort({ ts: 1 })
            .limit(2000)
            .lean();

          if (docs.length > 0) {
            const samples: HealthCheckSample[] = docs.map((d) => ({
              ts: d.ts.toISOString(),
              ok: d.ok,
              statusCode: d.statusCode ?? null,
              latencyMs: d.latencyMs,
              error: d.error ?? null,
            }));
            const totalChecks = samples.length;
            const failedChecks = samples.filter((s) => !s.ok).length;
            const slaPercent = Number((((totalChecks - failedChecks) / totalChecks) * 100).toFixed(2));
            const avgLatencyMs = Math.round(
              samples.reduce((acc, s) => acc + s.latencyMs, 0) / totalChecks,
            );
            const sortedLat = samples.map((s) => s.latencyMs).sort((a, b) => a - b);
            const p95LatencyMs =
              sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))] ?? null;

            return {
              targetId: target.id,
              name: target.name,
              url: target.url,
              range,
              source,
              slaPercent,
              avgLatencyMs,
              p95LatencyMs,
              totalChecks,
              failedChecks,
              points: downsampleSamples(samples, 180),
            };
          }
        } else {
          // Para 7d/30d: agrega estatísticas globais e buckets temporais diretamente no MongoDB (sem truncar dias recentes!)
          const bucketMs = Math.max(60_000, Math.floor(rangeMs / 180));
          const [statsAgg, bucketAgg] = await Promise.all([
            ServiceHealthModel.aggregate<{
              totalChecks: number;
              failedChecks: number;
              avgLatencyMs: number;
            }>([
              {
                $match: {
                  'meta.target': target.url,
                  'meta.kind': 'http',
                  ts: { $gte: sinceDate },
                },
              },
              {
                $group: {
                  _id: null,
                  totalChecks: { $sum: 1 },
                  failedChecks: { $sum: { $cond: ['$ok', 0, 1] } },
                  avgLatencyMs: { $avg: '$latencyMs' },
                },
              },
            ]),
            ServiceHealthModel.aggregate<{
              _id: number;
              ts: Date;
              allOk: boolean;
              statusCode: number | null;
              avgLatencyMs: number;
              maxLatencyMs: number;
              lastError: string | null;
            }>([
              {
                $match: {
                  'meta.target': target.url,
                  'meta.kind': 'http',
                  ts: { $gte: sinceDate },
                },
              },
              { $sort: { ts: 1 } },
              {
                $group: {
                  _id: {
                    $subtract: [{ $toLong: '$ts' }, { $mod: [{ $toLong: '$ts' }, bucketMs] }],
                  },
                  ts: { $last: '$ts' },
                  failCount: { $sum: { $cond: ['$ok', 0, 1] } },
                  statusCode: { $last: '$statusCode' },
                  avgLatencyMs: { $avg: '$latencyMs' },
                  maxLatencyMs: { $max: '$latencyMs' },
                  lastError: { $last: '$error' },
                },
              },
              {
                $project: {
                  ts: 1,
                  allOk: { $eq: ['$failCount', 0] },
                  statusCode: 1,
                  avgLatencyMs: 1,
                  maxLatencyMs: 1,
                  lastError: 1,
                },
              },
              { $sort: { _id: 1 } },
            ]),
          ]);

          const stat = statsAgg[0];
          if (stat && stat.totalChecks > 0) {
            const points: HealthCheckSample[] = bucketAgg.map((b) => ({
              ts: new Date(b.ts).toISOString(),
              ok: b.allOk,
              statusCode: b.statusCode ?? null,
              latencyMs: Math.round(b.avgLatencyMs ?? 0),
              error: b.allOk ? null : (b.lastError ?? 'Falha no período'),
            }));
            const sortedLat = bucketAgg.map((b) => Math.round(b.maxLatencyMs ?? 0)).sort((a, b) => a - b);
            const p95LatencyMs =
              sortedLat.length > 0
                ? (sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))] ?? null)
                : null;
            return {
              targetId: target.id,
              name: target.name,
              url: target.url,
              range,
              source,
              slaPercent: Number(
                (((stat.totalChecks - stat.failedChecks) / stat.totalChecks) * 100).toFixed(2),
              ),
              avgLatencyMs: Math.round(stat.avgLatencyMs ?? 0),
              p95LatencyMs,
              totalChecks: stat.totalChecks,
              failedChecks: stat.failedChecks,
              points,
            };
          }
        }
      } catch {
        // Fallback para memória
      }
    }

    const samples = (this.memorySamples.get(target.url) ?? []).filter((s) => Date.parse(s.ts) >= sinceMs);
    const totalChecks = samples.length;
    const failedChecks = samples.filter((s) => !s.ok).length;
    const slaPercent =
      totalChecks > 0 ? Number((((totalChecks - failedChecks) / totalChecks) * 100).toFixed(2)) : null;
    const avgLatencyMs =
      totalChecks > 0
        ? Math.round(samples.reduce((acc, s) => acc + s.latencyMs, 0) / totalChecks)
        : null;
    const sortedLat = samples.map((s) => s.latencyMs).sort((a, b) => a - b);
    const p95LatencyMs =
      sortedLat.length > 0
        ? (sortedLat[Math.min(sortedLat.length - 1, Math.floor(sortedLat.length * 0.95))] ?? null)
        : null;

    return {
      targetId: target.id,
      name: target.name,
      url: target.url,
      range,
      source,
      slaPercent,
      avgLatencyMs,
      p95LatencyMs,
      totalChecks,
      failedChecks,
      points: downsampleSamples(samples, 180),
    };
  }

  private async ensureTlsInfo(rawUrl: string, force: boolean): Promise<TlsProbeCacheEntry | null> {
    if (!rawUrl.startsWith('https://')) return null;
    const now = Date.now();
    const cached = this.tlsCache.get(rawUrl);
    if (!force && cached && now - cached.checkedAtMs < TLS_CACHE_TTL_MS) {
      return cached;
    }
    const probed = await this.probeTlsCertificate(rawUrl);
    if (probed) {
      this.tlsCache.set(rawUrl, probed);
    }
    return probed;
  }

  private async probeTlsCertificate(rawUrl: string): Promise<TlsProbeCacheEntry | null> {
    let parsed: URL;
    try {
      parsed = await assertSafeResolvedUrl(rawUrl);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:') return null;

    const host = parsed.hostname.replace(/^\[|\]$/g, '');
    const port = parsed.port ? Number(parsed.port) : 443;

    return new Promise<TlsProbeCacheEntry | null>((resolve) => {
      let settled = false;
      const done = (value: TlsProbeCacheEntry | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!socket.destroyed) socket.destroy();
        resolve(value);
      };

      const socket = tls.connect({
        host,
        port,
        servername: net.isIP(host) === 0 ? host : undefined,
        rejectUnauthorized: false,
      });

      const timer = setTimeout(() => done(null), 5_000);
      timer.unref?.();

      socket.once('secureConnect', () => {
        try {
          const cert = socket.getPeerCertificate();
          if (!cert || !cert.valid_to) {
            done(null);
            return;
          }
          const expiresMs = Date.parse(cert.valid_to);
          if (!Number.isFinite(expiresMs)) {
            done(null);
            return;
          }
          const daysRemaining = Math.floor((expiresMs - Date.now()) / (24 * 60 * 60 * 1000));
          const issuerObj = cert.issuer as Record<string, string | string[] | undefined> | undefined;
          const rawIssuer = issuerObj?.O ?? issuerObj?.CN ?? null;
          const issuer = Array.isArray(rawIssuer)
            ? rawIssuer[0] ?? null
            : typeof rawIssuer === 'string'
              ? rawIssuer
              : null;

          done({
            checkedAtMs: Date.now(),
            tlsDaysRemaining: daysRemaining,
            tlsExpiresAt: new Date(expiresMs).toISOString(),
            tlsIssuer: issuer ? issuer.slice(0, 80) : null,
          });
        } catch {
          done(null);
        }
      });

      socket.once('error', () => done(null));
    });
  }

  private async probeUrl(url: string): Promise<HealthCheckSample> {
    const started = performance.now();
    try {
      await assertSafeResolvedUrl(url);
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'VMControl-HealthCheck/2.0' },
      });
      await res.body?.cancel().catch(() => undefined);
      const latencyMs = Math.round(performance.now() - started);
      // 2xx e 3xx (ex: 302 Cloudflare Access) indicam serviço/borda online e respondendo
      const ok = res.status >= 200 && res.status < 400;
      return {
        ts: new Date().toISOString(),
        ok,
        statusCode: res.status,
        latencyMs,
        error: ok ? null : `HTTP ${res.status}`,
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - started);
      return {
        ts: new Date().toISOString(),
        ok: false,
        statusCode: null,
        latencyMs,
        error: err instanceof Error ? err.message : 'Timeout ou erro de rede',
      };
    }
  }

  private async persistSample(targetUrl: string, sample: HealthCheckSample): Promise<void> {
    const arr = this.memorySamples.get(targetUrl) ?? [];
    arr.push(sample);
    if (arr.length > MAX_MEMORY_SAMPLES_PER_TARGET) {
      arr.shift();
    }
    this.memorySamples.set(targetUrl, arr);

    if (this.mongo.isConnected()) {
      try {
        await ServiceHealthModel.create({
          ts: new Date(sample.ts),
          meta: { target: targetUrl, kind: 'http' },
          ok: sample.ok,
          statusCode: sample.statusCode,
          latencyMs: sample.latencyMs,
          error: sample.error ?? undefined,
        });
      } catch {
        // Ignora erro transitório no Atlas
      }
    }
  }
}
