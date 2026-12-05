import { PanelSettingModel } from '../database/models/panel-setting.model.js';
import type { MongoManager } from '../database/mongo.js';
import type { CryptoVault } from './crypto-vault.js';
import type { LocalSecurityStore } from './local-security-store.js';

/**
 * Armazena configurações sensíveis de integrações criptografadas (AES-256-GCM)
 * no documento global `panel_settings` do MongoDB Atlas com sincronização bidirecional
 * baseada em timestamp contra o cache local 0600 (`LocalSecurityStore`).
 */
export class EncryptedSettingsService {
  private cache: Record<string, string> = {};
  private hydratedFromDb = false;

  constructor(
    private readonly vault: CryptoVault,
    private readonly mongo: MongoManager,
    private readonly localStore: LocalSecurityStore,
  ) {
    const local = this.localStore.read();
    this.cache = { ...(local.encryptedVault ?? {}) };
  }

  private async syncFromStorage(force = false): Promise<void> {
    if (!this.mongo.isConnected()) return;
    if (this.hydratedFromDb && !force) return;

    try {
      const local = this.localStore.read();
      const localUpdatedMs = local.encryptedVaultUpdatedAt
        ? Date.parse(local.encryptedVaultUpdatedAt) || 0
        : 0;
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      const mongoVault =
        doc?.encryptedVault && typeof doc.encryptedVault === 'object'
          ? (doc.encryptedVault as Record<string, string>)
          : null;
      const mongoUpdatedMs = doc?.encryptedVaultUpdatedAt
        ? new Date(doc.encryptedVaultUpdatedAt).getTime()
        : 0;

      if (localUpdatedMs > mongoUpdatedMs) {
        void PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              encryptedVault: this.cache,
              encryptedVaultUpdatedAt: new Date(localUpdatedMs),
            },
          },
          { upsert: true },
        ).catch(() => undefined);
        this.hydratedFromDb = true;
        return;
      }

      if (mongoVault && (Object.keys(mongoVault).length > 0 || mongoUpdatedMs > localUpdatedMs)) {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(mongoVault)) {
          if (typeof v === 'string') clean[k] = v;
        }
        this.cache = clean;
        this.persistLocal(mongoUpdatedMs > 0 ? new Date(mongoUpdatedMs).toISOString() : null);
      }
      this.hydratedFromDb = true;
    } catch {
      // Degradação graciosa: mantém cache local em memória
    }
  }

  private persistLocal(updatedAtIso: string | null): void {
    this.localStore.patch({
      encryptedVault: { ...this.cache },
      encryptedVaultUpdatedAt: updatedAtIso,
    });
  }

  private async persistAll(): Promise<void> {
    const now = new Date();
    this.persistLocal(now.toISOString());
    if (this.mongo.isConnected()) {
      try {
        await PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              encryptedVault: { ...this.cache },
              encryptedVaultUpdatedAt: now,
            },
          },
          { upsert: true },
        );
        this.hydratedFromDb = true;
      } catch {
        // Já salvo no fallback local 0600
      }
    }
  }

  async getSecret<T>(key: string, fallback: T): Promise<T> {
    await this.syncFromStorage(false);
    const encoded = this.cache[key];
    if (!encoded) return fallback;
    try {
      return this.vault.decryptJson<T>(encoded);
    } catch {
      return fallback;
    }
  }

  async setSecret(key: string, value: unknown): Promise<void> {
    await this.syncFromStorage(false);
    this.cache[key] = this.vault.encryptJson(value);
    await this.persistAll();
  }

  async deleteSecret(key: string): Promise<void> {
    await this.syncFromStorage(false);
    if (!(key in this.cache)) return;
    delete this.cache[key];
    await this.persistAll();
  }

  getSource(): 'mongodb' | 'memory' {
    return this.mongo.isConnected() ? 'mongodb' : 'memory';
  }

  resetHydration(): void {
    this.hydratedFromDb = false;
  }

  async reloadFromMongo(): Promise<void> {
    this.hydratedFromDb = false;
    if (!this.mongo.isConnected()) return;
    try {
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      const mongoVault =
        doc?.encryptedVault && typeof doc.encryptedVault === 'object'
          ? (doc.encryptedVault as Record<string, string>)
          : null;
      if (mongoVault) {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(mongoVault)) {
          if (typeof v === 'string') clean[k] = v;
        }
        this.cache = clean;
        const mongoUpdatedMs = doc?.encryptedVaultUpdatedAt
          ? new Date(doc.encryptedVaultUpdatedAt).getTime()
          : 0;
        this.persistLocal(
          mongoUpdatedMs > 0 ? new Date(mongoUpdatedMs).toISOString() : new Date().toISOString(),
        );
      }
      this.hydratedFromDb = true;
    } catch {
      // fallback local
    }
  }
}
