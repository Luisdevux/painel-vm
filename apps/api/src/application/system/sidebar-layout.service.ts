import { SidebarLayoutSchema, type SidebarLayout } from '@vmcontrol/shared';
import { DbUnavailableError } from '../../domain/errors/app-error.js';
import { UserLayoutModel } from '../../infrastructure/database/models/user-layout.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';

export class SidebarLayoutService {
  constructor(private readonly mongo: MongoManager) {}

  async get(email: string): Promise<SidebarLayout> {
    if (!this.mongo.isConnected()) {
      return { hidden: null };
    }
    const doc = await UserLayoutModel.findOne({ email: email.toLowerCase() }).lean();
    const parsed = SidebarLayoutSchema.safeParse({ hidden: doc?.sidebarHidden ?? null });
    return parsed.success ? parsed.data : { hidden: null };
  }

  async save(email: string, layout: SidebarLayout): Promise<SidebarLayout> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('Banco do painel desconectado: a barra lateral não foi salva.');
    }
    await UserLayoutModel.updateOne(
      { email: email.toLowerCase() },
      { $set: { sidebarHidden: layout.hidden } },
      { upsert: true },
    );
    return layout;
  }
}
