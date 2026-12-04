import mongoose from 'mongoose';
import type {
  PanelDatabaseImportBody,
  PanelDatabaseMigrateBody,
  PanelDatabaseMigrateResult,
  PanelDatabaseStatus,
  PanelDatabaseTestResult,
  PanelDbCollectionStat,
} from '@vmcontrol/shared';
import { AppError, ValidationError } from '../../domain/errors/app-error.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { CryptoVault } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import type { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';

export interface PanelCollectionDescriptor {
  name: string;
  label: string;
  isMetrics?: boolean;
}

export const PANEL_COLLECTIONS: readonly PanelCollectionDescriptor[] = [
  { name: 'panel_settings', label: 'Configurações, PINs, Usuários e Cofre AES' },
  { name: 'audit_logs', label: 'Logs de Auditoria' },
  { name: 'command_snippets', label: 'Snippets de Terminal' },
  { name: 'health_check_targets', label: 'Alvos de Monitoramento SLA' },
  { name: 'service_health', label: 'Histórico de Checks SLA' },
  { name: 'alert_events', label: 'Histórico de Alertas / Incidentes' },
  { name: 'backup_runs', label: 'Histórico de Backups S3/R2' },
  { name: 'host_metrics', label: 'Telemetria Histórica (CPU/RAM/Disco)', isMetrics: true },
];

const PANEL_COLLECTION_NAMES = new Set(PANEL_COLLECTIONS.map((c) => c.name));
const MIGRATE_BATCH_SIZE = 500;
const EXPORT_MAX_DOCS_PER_COLL = 10_000;

export function assertValidMongoUri(rawUri: string): {
  uri: string;
  host: string;
  database: string;
} {
  const uri = rawUri.trim();
  if (!/^mongodb(\+srv)?:\/\//i.test(uri)) {
    throw new ValidationError('A URI deve começar com mongodb:// ou mongodb+srv://.');
  }
  if (/[\r\n\0]/.test(uri)) {
    throw new ValidationError('A URI MongoDB contém caracteres inválidos.');
  }
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    throw new ValidationError('Formato de URI MongoDB inválido.');
  }
  const host = parsed.host || '';
  if (!host) {
    throw new ValidationError('Host ausente na URI MongoDB.');
  }
  const rawDb = parsed.pathname.replace(/^\/+/, '').split('/')[0]?.trim() || 'test';
  return { uri, host, database: rawDb };
}

export function maskMongoUri(rawUri: string): string {
  const trimmed = rawUri.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    const scheme = u.protocol;
    const auth = u.username
      ? `${decodeURIComponent(u.username)}:${u.password ? '••••' : ''}@`
      : '';
    const pathPart = u.pathname && u.pathname !== '/' ? u.pathname : '';
    return `${scheme}//${auth}${u.host}${pathPart}`;
  } catch {
    return trimmed.replace(/:\/\/([^:@/]+):([^@/]+)@/, '://$1:••••@');
  }
}

export class PanelDatabaseService {
  constructor(
    private readonly mongo: MongoManager,
    private readonly vault: CryptoVault,
    private readonly localStore: LocalSecurityStore,
    private readonly encryptedSettings: EncryptedSettingsService,
    private readonly envMongoUri: string,
  ) {}

  private getCurrentSource(): 'panel-override' | 'env' | 'disabled' {
    const local = this.localStore.read();
    if (local.mongoUriEncrypted) return 'panel-override';
    if (this.envMongoUri.trim()) return 'env';
    return 'disabled';
  }

  private async inspectCollectionStats(
    db: NonNullable<typeof mongoose.connection.db>,
  ): Promise<PanelDbCollectionStat[]> {
    const stats: PanelDbCollectionStat[] = [];
    for (const col of PANEL_COLLECTIONS) {
      try {
        const handle = db.collection(col.name);
        const count = await handle.countDocuments();
        let sizeBytes = 0;
        if (count > 0) {
          try {
            const agg = await handle
              .aggregate([{ $collStats: { storageStats: {} } }])
              .toArray();
            const first = agg[0] as { storageStats?: { size?: number; storageSize?: number } } | undefined;
            sizeBytes = Number(first?.storageStats?.size ?? first?.storageStats?.storageSize ?? 0) || 0;
          } catch {
            sizeBytes = 0;
          }
        }
        stats.push({
          name: col.name,
          label: col.label,
          count,
          sizeBytes,
          isMetrics: Boolean(col.isMetrics),
        });
      } catch {
        stats.push({
          name: col.name,
          label: col.label,
          count: 0,
          sizeBytes: 0,
          isMetrics: Boolean(col.isMetrics),
        });
      }
    }
    return stats;
  }

  async getStatus(): Promise<PanelDatabaseStatus> {
    const state = this.mongo.getState();
    const activeUri = this.mongo.getUri();
    const source = this.getCurrentSource();
    const local = this.localStore.read();

    let host: string | null = null;
    let parsedDb: string | null = state.database;
    if (activeUri.trim()) {
      try {
        const parsed = assertValidMongoUri(activeUri);
        host = parsed.host;
        if (!parsedDb) parsedDb = parsed.database;
      } catch {
        // noop
      }
    }

    let mongoVersion: string | null = null;
    let latencyMs: number | null = null;
    let collections: PanelDbCollectionStat[] = PANEL_COLLECTIONS.map((c) => ({
      name: c.name,
      label: c.label,
      count: 0,
      sizeBytes: 0,
      isMetrics: Boolean(c.isMetrics),
    }));

    if (this.mongo.isConnected() && mongoose.connection.db) {
      const db = mongoose.connection.db;
      const t0 = Date.now();
      try {
        await db.admin().ping();
        latencyMs = Date.now() - t0;
      } catch {
        latencyMs = null;
      }
      try {
        const buildInfo = (await db.admin().command({ buildInfo: 1 })) as { version?: string };
        mongoVersion = typeof buildInfo.version === 'string' ? buildInfo.version : null;
      } catch {
        mongoVersion = null;
      }
      collections = await this.inspectCollectionStats(db);
    }

    const totalDocuments = collections.reduce((acc, c) => acc + c.count, 0);
    const totalSizeBytes = collections.reduce((acc, c) => acc + c.sizeBytes, 0);

    return {
      status: state.status,
      source,
      hasEnvFallback: Boolean(this.envMongoUri.trim()),
      maskedUri: maskMongoUri(activeUri),
      database: parsedDb,
      host,
      mongoVersion,
      latencyMs,
      lastError: state.lastError,
      updatedAt: local.mongoUriUpdatedAt ?? null,
      collections,
      totalDocuments,
      totalSizeBytes,
    };
  }

  private async openIsolatedConnection(uri: string): Promise<mongoose.Connection> {
    const conn = mongoose.createConnection(uri, {
      serverSelectionTimeoutMS: 7000,
      connectTimeoutMS: 7000,
      socketTimeoutMS: 30_000,
      maxPoolSize: 4,
    });
    await conn.asPromise();
    return conn;
  }

  async testUri(rawUri: string): Promise<PanelDatabaseTestResult> {
    const { uri, host, database } = assertValidMongoUri(rawUri);
    const started = Date.now();
    let conn: mongoose.Connection | null = null;
    try {
      conn = await this.openIsolatedConnection(uri);
      const db = conn.db;
      if (!db) {
        throw new Error('Conexão aberta sem referência de database.');
      }
      await db.admin().ping();
      const latencyMs = Date.now() - started;

      let mongoVersion: string | null = null;
      try {
        const info = (await db.admin().command({ buildInfo: 1 })) as { version?: string };
        mongoVersion = typeof info.version === 'string' ? info.version : null;
      } catch {
        mongoVersion = null;
      }

      const listed = await db.listCollections({}, { nameOnly: true }).toArray();
      const existingCollections: Array<{ name: string; count: number }> = [];
      for (const item of listed.slice(0, 30)) {
        const name = item.name;
        if (!name || name.startsWith('system.')) continue;
        try {
          const count = await db.collection(name).countDocuments();
          existingCollections.push({ name, count });
        } catch {
          existingCollections.push({ name, count: 0 });
        }
      }
      existingCollections.sort((a, b) => a.name.localeCompare(b.name));

      return {
        ok: true,
        maskedUri: maskMongoUri(uri),
        database: db.databaseName || database,
        host,
        mongoVersion,
        latencyMs,
        existingCollections,
      };
    } catch (err) {
      throw new AppError(
        400,
        'COMMAND_FAILED',
        `Falha ao conectar na URI MongoDB: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
      );
    } finally {
      if (conn) {
        await conn.close().catch(() => undefined);
      }
    }
  }

  private persistEncryptedOverride(uri: string): void {
    const encrypted = this.vault.encryptJson({ uri });
    this.localStore.patch({
      mongoUriEncrypted: encrypted,
      mongoUriUpdatedAt: new Date().toISOString(),
    });
  }

  async switchUriOnly(rawUri: string): Promise<PanelDatabaseStatus> {
    const { uri } = assertValidMongoUri(rawUri);
    // Testa antes de mexer na conexão viva
    await this.testUri(uri);
    await this.mongo.switchUri(uri);
    this.persistEncryptedOverride(uri);
    this.encryptedSettings.resetHydration();
    return this.getStatus();
  }

  async resetToEnv(): Promise<PanelDatabaseStatus> {
    const envUri = this.envMongoUri.trim();
    if (!envUri) {
      throw new ValidationError('Nenhuma MONGODB_URI padrão está definida no .env do serviço.');
    }
    await this.mongo.switchUri(envUri);
    this.localStore.patch({
      mongoUriEncrypted: null,
      mongoUriUpdatedAt: null,
    });
    this.encryptedSettings.resetHydration();
    return this.getStatus();
  }

  async migrateAndSwitch(body: PanelDatabaseMigrateBody): Promise<PanelDatabaseMigrateResult> {
    if (!this.mongo.isConnected() || !mongoose.connection.db) {
      throw new ValidationError('O banco MongoDB de origem precisa estar conectado para migrar os dados.');
    }

    const sourceDb = mongoose.connection.db;
    const targetInfo = assertValidMongoUri(body.targetUri);
    const sourceUri = this.mongo.getUri();
    if (sourceUri.trim()) {
      try {
        const srcInfo = assertValidMongoUri(sourceUri);
        if (
          srcInfo.host.toLowerCase() === targetInfo.host.toLowerCase() &&
          srcInfo.database === (sourceDb.databaseName || targetInfo.database)
        ) {
          throw new ValidationError(
            'A URI de destino aponta para o mesmo host e database da conexão atual.',
          );
        }
      } catch (err) {
        if (err instanceof ValidationError) throw err;
      }
    }

    const selectedNames =
      body.collections && body.collections.length > 0
        ? body.collections.filter((n) => PANEL_COLLECTION_NAMES.has(n))
        : PANEL_COLLECTIONS.filter((c) => body.includeMetrics || !c.isMetrics).map((c) => c.name);

    if (selectedNames.length === 0) {
      throw new ValidationError('Selecione ao menos uma coleção válida do painel para migrar.');
    }

    const started = Date.now();
    let targetConn: mongoose.Connection | null = null;
    const migrated: Array<{ name: string; copied: number; sourceCount: number }> = [];
    let totalCopied = 0;
    let targetDbName = targetInfo.database;

    try {
      targetConn = await this.openIsolatedConnection(targetInfo.uri);
      const targetDb = targetConn.db;
      if (!targetDb) {
        throw new Error('Conexão de destino sem database ativo.');
      }
      await targetDb.admin().ping();
      targetDbName = targetDb.databaseName || targetInfo.database;

      for (const collName of selectedNames) {
        const srcColl = sourceDb.collection(collName);
        const dstColl = targetDb.collection(collName);
        const sourceCount = await srcColl.countDocuments();

        if (body.mode === 'replace') {
          await dstColl.deleteMany({});
        }

        let copied = 0;
        if (sourceCount > 0) {
          const cursor = srcColl.find({});
          let batch: Array<Record<string, unknown>> = [];

          const flushBatch = async () => {
            if (batch.length === 0) return;
            const ops = batch.map((doc) => ({
              replaceOne: {
                filter: { _id: doc._id },
                replacement: doc,
                upsert: true,
              },
            }));
            await dstColl.bulkWrite(ops as never, { ordered: false });
            copied += batch.length;
            batch = [];
          };

          for await (const doc of cursor) {
            batch.push(doc as Record<string, unknown>);
            if (batch.length >= MIGRATE_BATCH_SIZE) {
              await flushBatch();
            }
          }
          await flushBatch();
        }

        totalCopied += copied;
        migrated.push({ name: collName, copied, sourceCount });
      }
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      throw new AppError(
        502,
        'COMMAND_FAILED',
        `Erro durante a migração para o MongoDB de destino: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
      );
    } finally {
      if (targetConn) {
        await targetConn.close().catch(() => undefined);
      }
    }

    let switched = false;
    if (body.switchActive) {
      await this.mongo.switchUri(targetInfo.uri);
      this.persistEncryptedOverride(targetInfo.uri);
      this.encryptedSettings.resetHydration();
      switched = true;
    }

    return {
      ok: true,
      switched,
      maskedTargetUri: maskMongoUri(targetInfo.uri),
      targetDatabase: targetDbName,
      durationMs: Date.now() - started,
      totalCopied,
      migrated,
    };
  }

  async exportSnapshot(includeMetrics = false): Promise<{
    format: 'vmcontrol-mongo-snapshot-v1';
    exportedAt: string;
    sourceDatabase: string | null;
    collections: Record<string, unknown[]>;
  }> {
    if (!this.mongo.isConnected() || !mongoose.connection.db) {
      throw new ValidationError('MongoDB desconectado — não é possível exportar o snapshot.');
    }
    const db = mongoose.connection.db;
    const { EJSON } = mongoose.mongo.BSON;
    const collections: Record<string, unknown[]> = {};

    const chosen = PANEL_COLLECTIONS.filter((c) => includeMetrics || !c.isMetrics);
    for (const col of chosen) {
      const docs = await db
        .collection(col.name)
        .find({})
        .limit(EXPORT_MAX_DOCS_PER_COLL)
        .toArray();
      collections[col.name] = docs.map((d) => EJSON.serialize(d));
    }

    return {
      format: 'vmcontrol-mongo-snapshot-v1',
      exportedAt: new Date().toISOString(),
      sourceDatabase: db.databaseName ?? null,
      collections,
    };
  }

  async importSnapshot(body: PanelDatabaseImportBody): Promise<{
    ok: boolean;
    totalImported: number;
    collections: Array<{ name: string; imported: number }>;
  }> {
    if (!this.mongo.isConnected() || !mongoose.connection.db) {
      throw new ValidationError('MongoDB desconectado — conecte um banco antes de importar.');
    }
    const db = mongoose.connection.db;
    const { EJSON } = mongoose.mongo.BSON;

    const results: Array<{ name: string; imported: number }> = [];
    let totalImported = 0;

    for (const [collName, rawDocs] of Object.entries(body.snapshot.collections)) {
      if (!PANEL_COLLECTION_NAMES.has(collName) || !Array.isArray(rawDocs)) continue;
      const dst = db.collection(collName);
      if (body.mode === 'replace') {
        await dst.deleteMany({});
      }
      if (rawDocs.length === 0) {
        results.push({ name: collName, imported: 0 });
        continue;
      }

      const docs = rawDocs
        .slice(0, EXPORT_MAX_DOCS_PER_COLL)
        .map((item) => EJSON.deserialize(item as Record<string, unknown>) as Record<string, unknown>);

      for (let i = 0; i < docs.length; i += MIGRATE_BATCH_SIZE) {
        const slice = docs.slice(i, i + MIGRATE_BATCH_SIZE);
        const ops = slice.map((doc) => ({
          replaceOne: {
            filter: { _id: doc._id },
            replacement: doc,
            upsert: true,
          },
        }));
        await dst.bulkWrite(ops as never, { ordered: false });
      }
      totalImported += docs.length;
      results.push({ name: collName, imported: docs.length });
    }

    this.encryptedSettings.resetHydration();
    return { ok: true, totalImported, collections: results };
  }
}
