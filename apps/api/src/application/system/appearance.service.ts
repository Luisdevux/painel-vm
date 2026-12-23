import { UserAppearanceSchema, type UserAppearanceResponse } from '@vmcontrol/shared';
import { DbUnavailableError } from '../../domain/errors/app-error.js';
import { UserLayoutModel } from '../../infrastructure/database/models/user-layout.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';

export class AppearanceService {
  constructor(private readonly mongo: MongoManager) {}

  async get(email: string): Promise<UserAppearanceResponse> {
    if (!this.mongo.isConnected()) {
      return { appearance: null };
    }
    const doc = await UserLayoutModel.findOne({ email: email.toLowerCase() }).lean();
    const parsed = UserAppearanceSchema.safeParse(doc?.appearance ?? null);
    return { appearance: parsed.success ? parsed.data : null };
  }

  async save(email: string, payload: UserAppearanceResponse): Promise<UserAppearanceResponse> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('Banco do painel desconectado: a aparência não foi salva.');
    }
    await UserLayoutModel.updateOne(
      { email: email.toLowerCase() },
      { $set: { appearance: payload.appearance } },
      { upsert: true },
    );
    return payload;
  }
}
