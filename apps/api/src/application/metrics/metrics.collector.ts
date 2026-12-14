import os from 'node:os';
import type {
  HostMetricSnapshot,
  MetricsHistoryResponse,
  MetricsRange,
} from '@vmcontrol/shared';
import { HostMetricModel } from '../../infrastructure/database/models/host-metric.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { ProcReader } from '../../infrastructure/os/proc-reader.js';

const MAX_RING_POINTS = 360;

function downsampleEvenly<T>(items: T[], maxPoints: number): T[] {
  if (items.length <= maxPoints) return items;
  const result: T[] = [];
  const step = (items.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round(i * step);
    const item = items[idx];
    if (item !== undefined) result.push(item);
  }
  return result;
}

const RANGE_MS: Record<MetricsRange, number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

export class MetricsCollector {
  private readonly ring: HostMetricSnapshot[] = [];
  private readonly listeners = new Set<(snapshot: HostMetricSnapshot) => void>();
  private collectTimer: NodeJS.Timeout | null = null;
  private liveTimer: NodeJS.Timeout | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private latest: HostMetricSnapshot | null = null;
  private collectingPromise: Promise<HostMetricSnapshot> | null = null;
  private readonly hostname = os.hostname();

  constructor(
    private readonly procReader: ProcReader,
    private readonly mongo: MongoManager,
    private readonly collectIntervalMs: number,
    private readonly flushIntervalMs: number,
  ) {}

  async start(): Promise<void> {
    if (this.collectTimer) return;
    await this.collectOnce().catch(() => undefined);
    this.collectTimer = setInterval(() => {
      // Quando há clientes no WebSocket ao vivo, liveTimer já coleta em alta frequência
      if (this.liveTimer) return;
      void this.collectOnce().catch(() => undefined);
    }, this.collectIntervalMs);
    this.collectTimer.unref();

    this.flushTimer = setInterval(() => {
      void this.flushLatestToMongo().catch(() => undefined);
    }, this.flushIntervalMs);
    this.flushTimer.unref();
  }

  stop(): void {
    if (this.collectTimer) {
      clearInterval(this.collectTimer);
      this.collectTimer = null;
    }
    if (this.liveTimer) {
      clearInterval(this.liveTimer);
      this.liveTimer = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.listeners.clear();
  }

  subscribe(cb: (snapshot: HostMetricSnapshot) => void): () => void {
    this.listeners.add(cb);
    if (!this.liveTimer && this.listeners.size > 0) {
      this.liveTimer = setInterval(() => {
        void this.collectOnce().catch(() => undefined);
      }, 2_000);
      this.liveTimer.unref();
    }
    return () => {
      this.listeners.delete(cb);
      if (this.listeners.size === 0 && this.liveTimer) {
        clearInterval(this.liveTimer);
        this.liveTimer = null;
      }
    };
  }

  getSubscriberCount(): number {
    return this.listeners.size;
  }

  async collectOnce(): Promise<HostMetricSnapshot> {
    if (this.collectingPromise) {
      return this.latest ?? this.collectingPromise;
    }
    this.collectingPromise = (async () => {
      const snapshot = await this.procReader.readSnapshot();
      this.latest = snapshot;
      this.ring.push(snapshot);
      if (this.ring.length > MAX_RING_POINTS) {
        this.ring.shift();
      }
      for (const listener of this.listeners) {
        try {
          listener(snapshot);
        } catch {
          // noop
        }
      }
      return snapshot;
    })().finally(() => {
      this.collectingPromise = null;
    });
    return this.collectingPromise;
  }

  async getLatest(): Promise<HostMetricSnapshot> {
    if (this.latest) return this.latest;
    return this.collectOnce();
  }

  async getHistory(range: MetricsRange): Promise<MetricsHistoryResponse> {
    const sinceMs = Date.now() - RANGE_MS[range];
    const memoryPoints = this.ring.filter((p) => Date.parse(p.ts) >= sinceMs);

    if (this.mongo.isConnected()) {
      try {
        const rangeMs = RANGE_MS[range];
        const bucketMs = Math.max(60_000, Math.floor(rangeMs / 180));
        const sinceDate = new Date(sinceMs);

        // Para janelas longas (7d/30d), agrupa por bucket temporal no próprio MongoDB
        // evitando truncar os dias mais recentes por causa do .limit(3000).
        const docs =
          rangeMs <= 24 * 60 * 60 * 1000
            ? await HostMetricModel.find({ 'meta.host': this.hostname, ts: { $gte: sinceDate } })
                .sort({ ts: 1 })
                .limit(3000)
                .lean()
            : await HostMetricModel.aggregate<{
                ts: Date;
                cpu: HostMetricSnapshot['cpu'];
                memory: HostMetricSnapshot['memory'];
                load: HostMetricSnapshot['load'];
                disk: HostMetricSnapshot['disk'];
                diskIo?: HostMetricSnapshot['diskIo'];
                network: HostMetricSnapshot['network'];
                keepalive: HostMetricSnapshot['keepalive'];
              }>([
                { $match: { 'meta.host': this.hostname, ts: { $gte: sinceDate } } },
                { $sort: { ts: 1 } },
                {
                  $group: {
                    _id: {
                      $subtract: [
                        { $toLong: '$ts' },
                        { $mod: [{ $toLong: '$ts' }, bucketMs] },
                      ],
                    },
                    doc: { $last: '$$ROOT' },
                  },
                },
                { $sort: { _id: 1 } },
                { $replaceRoot: { newRoot: '$doc' } },
              ]);

        if (docs.length > 0) {
          const mongoPoints: HostMetricSnapshot[] = docs.map((d) => ({
            ts: new Date(d.ts).toISOString(),
            cpu: d.cpu,
            memory: d.memory,
            load: d.load,
            disk: d.disk,
            diskIo: d.diskIo,
            network: d.network,
            keepalive: d.keepalive,
          }));

          const lastMongoTs = Date.parse(mongoPoints[mongoPoints.length - 1]!.ts);
          const newerMemory = memoryPoints.filter((p) => Date.parse(p.ts) > lastMongoTs);
          const merged = [...mongoPoints, ...newerMemory];

          return {
            range,
            source: 'mongodb',
            points: downsampleEvenly(merged, 180),
          };
        }
      } catch {
        // Fallback silencioso para memória
      }
    }

    return {
      range,
      source: 'memory',
      points: downsampleEvenly(memoryPoints, 180),
    };
  }

  private async flushLatestToMongo(): Promise<void> {
    if (!this.latest || !this.mongo.isConnected()) return;
    const snap = this.latest;
    try {
      await HostMetricModel.create({
        ts: new Date(snap.ts),
        meta: { host: this.hostname },
        cpu: snap.cpu,
        memory: snap.memory,
        load: snap.load,
        disk: snap.disk,
        diskIo: snap.diskIo,
        network: snap.network,
        keepalive: snap.keepalive,
      });
    } catch {
      // Ignora falha transitória para não impactar a coleta em memória
    }
  }
}
