import { OverviewLayoutSchema, type OverviewLayout } from '@vmcontrol/shared';
import { DbUnavailableError } from '../../domain/errors/app-error.js';
import { UserLayoutModel } from '../../infrastructure/database/models/user-layout.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';

export class OverviewLayoutService {
  constructor(private readonly mongo: MongoManager) {}

  async get(email: string): Promise<OverviewLayout> {
    if (!this.mongo.isConnected()) {
      return { widgets: null };
    }
    const doc = await UserLayoutModel.findOne({ email: email.toLowerCase() }).lean();
    const parsed = OverviewLayoutSchema.safeParse({ widgets: doc?.overview ?? null });
    return parsed.success ? parsed.data : { widgets: null };
  }

  async save(email: string, layout: OverviewLayout): Promise<OverviewLayout> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('Banco do painel desconectado: a arrumação não foi salva.');
    }
    await UserLayoutModel.updateOne(
      { email: email.toLowerCase() },
      { $set: { overview: layout.widgets } },
      { upsert: true },
    );
    return layout;
  }
}
