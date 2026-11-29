import crypto from 'node:crypto';
import type {
  CreateHealthCheckBody,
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

interface TargetRecord {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

const DEFAULT_TARGETS: ReadonlyArray<Omit<TargetRecord, 'id'>> = [
  { name: 'Painel VM (Cloudflare Access)', url: 'https://luisfelipe.dpdns.org', enabled: true },
  { name: 'RotaRDV Painel', url: 'https://rotardv.luisfelipe.dpdns.org', enabled: true },
  { name: 'RotaRDV API', url: 'https://rotardv-api.luisfelipe.dpdns.org', enabled: true },
];

const MAX_MEMORY_SAMPLES_PER_TARGET = 48;

export class HealthCheckService {
  private readonly memoryTargets: TargetRecord[] = DEFAULT_TARGETS.map((t) => ({
    ...t,
    id: crypto.randomUUID(),
  }));
  private readonly memorySamples = new Map<string, HealthCheckSample[]>();
  private timer: NodeJS.Timeout | null = null;
  private seededChecked = false;

  constructor(
    private readonly mongo: MongoManager,
    private readonly intervalMs = 60_000,
  ) {}

  async start(): Promise<void> {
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
      if (count === 0) {
        await HealthCheckTargetModel.insertMany(DEFAULT_TARGETS);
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
      return {
        id: String(created._id),
        name: created.name,
        url: created.url,
        enabled: created.enabled,
        latest: sample,
        uptime24hPercent: sample.ok ? 100 : 0,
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
  }

  async listWithStatus(): Promise<HealthCheckListResponse> {
    const { source, targets } = await this.getTargets();
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const views = await Promise.all(
      targets.map(async (target): Promise<HealthCheckTargetView> => {
        let history: HealthCheckSample[] = [];

        if (this.mongo.isConnected()) {
          try {
            const docs = await ServiceHealthModel.find({
              'meta.target': target.url,
              'meta.kind': 'http',
              ts: { $gte: since24h },
            })
              .sort({ ts: -1 })
              .limit(1440)
              .lean();

            if (docs.length > 0) {
              history = docs
                .reverse()
                .map((d) => ({
                  ts: d.ts.toISOString(),
                  ok: d.ok,
                  statusCode: d.statusCode,
                  latencyMs: d.latencyMs,
                  error: d.error ?? null,
                }));
            }
          } catch {
            // Fallback para memória
          }
        }

        if (history.length === 0) {
          history = this.memorySamples.get(target.url) ?? [];
        }

        const latest = history.length > 0 ? history[history.length - 1]! : null;
        const okCount = history.filter((h) => h.ok).length;
        const uptime24hPercent =
          history.length > 0 ? Number(((okCount / history.length) * 100).toFixed(1)) : null;

        return {
          id: target.id,
          name: target.name,
          url: target.url,
          enabled: target.enabled,
          latest,
          uptime24hPercent,
          history: history.slice(-30),
        };
      }),
    );

    return { source, targets: views };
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
