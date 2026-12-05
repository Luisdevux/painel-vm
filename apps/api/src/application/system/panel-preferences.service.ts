import {
  PanelPreferencesSchema,
  type PanelPreferences,
  type UpdatePanelPreferencesBody,
} from '@vmcontrol/shared';
import { PanelSettingModel } from '../../infrastructure/database/models/panel-setting.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';

/**
 * Gerencia preferências globais do painel (timeout do modo elevado, retenção,
 * fuso horário de exibição, motor padrão de deploy e dicas para iniciantes),
 * com sincronização bidirecional MongoDB Atlas <-> cache local 0600.
 */
export class PanelPreferencesService {
  private prefs: PanelPreferences;
  private hydratedFromDb = false;

  constructor(
    defaultSudoTtlSeconds: number,
    private readonly mongo: MongoManager,
    private readonly localStore: LocalSecurityStore,
  ) {
    const clampedDefault = Math.min(3600, Math.max(300, Math.floor(defaultSudoTtlSeconds || 900)));
    const local = this.localStore.read().preferences;
    this.prefs = PanelPreferencesSchema.parse({
      sudoTtlSeconds: clampedDefault,
      ...(local ?? {}),
    });
  }

  getCached(): PanelPreferences {
    return { ...this.prefs };
  }

  private async syncFromStorage(force = false): Promise<void> {
    if (!this.mongo.isConnected()) return;
    if (this.hydratedFromDb && !force) return;

    try {
      const localData = this.localStore.read();
      const localUpdatedMs = localData.preferencesUpdatedAt
        ? Date.parse(localData.preferencesUpdatedAt) || 0
        : 0;
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      const mongoUpdatedMs = doc?.preferencesUpdatedAt
        ? new Date(doc.preferencesUpdatedAt).getTime()
        : 0;

      if (localUpdatedMs > mongoUpdatedMs && localData.preferences) {
        const parsed = PanelPreferencesSchema.parse({ ...this.prefs, ...localData.preferences });
        this.prefs = parsed;
        void PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              preferences: parsed,
              metricsRetentionDays: parsed.metricsRetentionDays,
              preferencesUpdatedAt: new Date(localUpdatedMs),
            },
          },
          { upsert: true },
        ).catch(() => undefined);
        this.hydratedFromDb = true;
        return;
      }

      if (doc?.preferences && typeof doc.preferences === 'object') {
        const parsed = PanelPreferencesSchema.parse({ ...this.prefs, ...doc.preferences });
        this.prefs = parsed;
        this.localStore.patch({
          preferences: parsed,
          preferencesUpdatedAt: mongoUpdatedMs > 0 ? new Date(mongoUpdatedMs).toISOString() : null,
        });
      }
      this.hydratedFromDb = true;
    } catch {
      // Degradação graciosa
    }
  }

  async get(): Promise<PanelPreferences> {
    await this.syncFromStorage(false);
    return { ...this.prefs };
  }

  async update(body: UpdatePanelPreferencesBody): Promise<PanelPreferences> {
    await this.syncFromStorage(true);
    const next = PanelPreferencesSchema.parse({
      ...this.prefs,
      ...body,
    });
    const now = new Date();
    this.prefs = next;
    this.localStore.patch({
      preferences: next,
      preferencesUpdatedAt: now.toISOString(),
    });

    if (this.mongo.isConnected()) {
      try {
        await PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              preferences: next,
              metricsRetentionDays: next.metricsRetentionDays,
              preferencesUpdatedAt: now,
            },
          },
          { upsert: true },
        );
        this.hydratedFromDb = true;
      } catch {
        // Já persistido localmente
      }
    }

    return { ...next };
  }

  async reloadFromMongo(): Promise<void> {
    this.hydratedFromDb = false;
    if (!this.mongo.isConnected()) return;
    try {
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      if (doc?.preferences && typeof doc.preferences === 'object') {
        const parsed = PanelPreferencesSchema.parse({ ...this.prefs, ...doc.preferences });
        this.prefs = parsed;
        const mongoUpdatedMs = doc.preferencesUpdatedAt
          ? new Date(doc.preferencesUpdatedAt).getTime()
          : 0;
        this.localStore.patch({
          preferences: parsed,
          preferencesUpdatedAt:
            mongoUpdatedMs > 0 ? new Date(mongoUpdatedMs).toISOString() : new Date().toISOString(),
        });
      }
      this.hydratedFromDb = true;
    } catch {
      // fallback local
    }
  }
}
