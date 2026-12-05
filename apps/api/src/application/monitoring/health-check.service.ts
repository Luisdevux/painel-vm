import crypto from 'node:crypto';
import type {
  CreateHealthCheckBody,
  HealthCheckDiscoveredCandidate,
  HealthCheckDiscoverResponse,
  HealthCheckHistoryRange,
  HealthCheckHistoryResponse,
  HealthCheckListResponse,
  HealthCheckSample,
  HealthCheckTargetView,
} from '@vmcontrol/shared';
import { DbUnavailableError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeHealthCheckUrl } from '../../domain/policies/url-policy.js';
import { HealthCheckTargetModel } from '../../infrastructure/database/models/health-check-target.model.js';
import { PanelSettingModel } from '../../infrastructure/database/models/panel-setting.model.js';
import { ServiceHealthModel } from '../../infrastructure/database/models/service-health.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { K8sConfigNetworkService } from '../k8s/k8s-config-network.service.js';
import type { CloudflareApiService } from './cloudflare-api.service.js';

interface TargetRecord {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export interface HealthCheckDiscoveryDeps {
  publicOrigin?: string;
  cloudflareApi?: CloudflareApiService;
  k8sConfigNet?: K8sConfigNetworkService;
}

function buildInitialDefaultTargets(publicOrigin?: string): Array<Omit<TargetRecord, 'id'>> {
  if (!publicOrigin?.trim()) return [];
  try {
    const parsed = assertSafeHealthCheckUrl(publicOrigin.trim());
    const normalized = parsed.toString().replace(/\/$/, '');
    return [{ name: 'Painel VM', url: normalized, enabled: true }];
  } catch {
    // Em dev (localhost/IP privado), inicia sem alvos externos chumbados
    return [];
  }
}

const MAX_MEMORY_SAMPLES_PER_TARGET = 48;
const LIST_CACHE_TTL_MS = 20_000;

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
  private cachedList: { tsMs: number; value: HealthCheckListResponse } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private seededChecked = false;

  private invalidateListCache(): void {
    this.cachedList = null;
  }

  resetAfterDatabaseChange(): void {
    this.seededChecked = false;
    this.cachedList = null;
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
      });
      const sample = await this.probeUrl(normalizedUrl);
      await this.persistSample(normalizedUrl, sample);
      this.invalidateListCache();
      return {
        id: String(created._id),
        name: created.name,
        url: created.url,
        enabled: created.enabled,
        latest: sample,
        uptime24hPercent: sample.ok ? 100 : 0,
        avgLatencyMs: sample.latencyMs,
        history: [sample],
      };
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        throw new ValidationError('Esta URL já está cadastrada nos health-checks.');
      }
      throw err;
    }
  }

  async deleteTarget(id: string): Promise<void> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('MongoDB Atlas desconectado.');
    }
    const deleted = await HealthCheckTargetModel.findByIdAndDelete(id);
    if (!deleted) {
      throw new NotFoundError('Alvo de health-check não encontrado.');
    }
    this.memorySamples.delete(deleted.url);
    this.invalidateListCache();
  }

  async runAllChecks(): Promise<void> {
    const { targets } = await this.getTargets();
    await Promise.all(
      targets
        .filter((t) => t.enabled)
        .map(async (target) => {
          const sample = await this.probeUrl(target.url);
          await this.persistSample(target.url, sample);
        }),
    );
    this.invalidateListCache();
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
      const mongoStat = mongoStatsByUrl.get(target.url);
      if (mongoStat && mongoStat.total > 0) {
        const history = mongoStat.recent;
        const latest = history.length > 0 ? history[history.length - 1]! : null;
        return {
          id: target.id,
          name: target.name,
          url: target.url,
          enabled: target.enabled,
          latest,
          uptime24hPercent: Number(((mongoStat.okCount / mongoStat.total) * 100).toFixed(1)),
          avgLatencyMs: mongoStat.avgLatencyMs,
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
        latest,
        uptime24hPercent,
        avgLatencyMs,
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

  private async probeUrl(url: string): Promise<HealthCheckSample> {
    const started = performance.now();
    try {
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
