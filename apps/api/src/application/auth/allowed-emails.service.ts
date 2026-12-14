import type { AllowedEmailEntry, AllowedEmailsResponse } from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { PanelSettingModel } from '../../infrastructure/database/models/panel-setting.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export interface EmailPinStatusLookup {
  pinConfigured: boolean;
  pinResetRequired: boolean;
  pinUpdatedAt: string | null;
  pinLockedUntil: string | null;
  hasLocalPassword?: boolean;
}

const DEFAULT_PIN_STATUS: EmailPinStatusLookup = {
  pinConfigured: false,
  pinResetRequired: false,
  pinUpdatedAt: null,
  pinLockedUntil: null,
  hasLocalPassword: false,
};

/**
 * Gerencia a allowlist dinâmica de e-mails autorizados a acessar o painel após o Cloudflare Access.
 * Combina os e-mails imutáveis do .env (owner/anti-lockout) com e-mails dinâmicos persistidos
 * no MongoDB Atlas + cache local protegido (chmod 600), aplicando alterações em tempo real sem restart.
 */
export class AllowedEmailsService {
  private readonly envEmails: ReadonlySet<string>;
  private readonly devOwnerEmail: string | null;
  private dynamicOwnerEmail: string | null = null;
  private dynamicEmails = new Set<string>();
  private hydratedFromDb = false;

  constructor(
    initialEnvEmails: readonly string[],
    private readonly mongo: MongoManager,
    private readonly localStore: LocalSecurityStore,
    devOwnerEmail?: string,
    private readonly localOwnerLookup?: () => string | null,
  ) {
    this.envEmails = new Set(
      initialEnvEmails.map(normalizeEmail).filter((e) => Boolean(e) && SIMPLE_EMAIL_RE.test(e)),
    );
    const cleanDev = devOwnerEmail ? normalizeEmail(devOwnerEmail) : '';
    this.devOwnerEmail = cleanDev && SIMPLE_EMAIL_RE.test(cleanDev) ? cleanDev : null;
    const localData = this.localStore.read();
    const storedOwner = localData.dynamicOwnerEmail ? normalizeEmail(localData.dynamicOwnerEmail) : '';
    this.dynamicOwnerEmail = storedOwner && SIMPLE_EMAIL_RE.test(storedOwner) ? storedOwner : null;
    const local = localData.allowedEmails ?? [];
    for (const email of local) {
      const clean = normalizeEmail(email);
      if (clean && SIMPLE_EMAIL_RE.test(clean) && !this.envEmails.has(clean)) {
        this.dynamicEmails.add(clean);
      }
    }
  }

  isOwner(email: string): boolean {
    const clean = normalizeEmail(email);
    if (!clean) return false;
    const localOwner = this.localOwnerLookup?.();
    if (localOwner && clean === normalizeEmail(localOwner)) {
      return true;
    }
    if (this.envEmails.size > 0) {
      return this.envEmails.has(clean);
    }
    if (localOwner) {
      return false;
    }
    if (this.devOwnerEmail) {
      return clean === this.devOwnerEmail;
    }
    if (this.dynamicOwnerEmail) {
      return clean === this.dynamicOwnerEmail;
    }
    if (this.dynamicEmails.size > 0) {
      return false;
    }
    return true;
  }

  async reloadFromMongo(): Promise<void> {
    this.hydratedFromDb = false;
    if (!this.mongo.isConnected()) return;
    try {
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      if (doc && Array.isArray(doc.allowedEmails)) {
        const next = new Set<string>();
        for (const e of doc.allowedEmails) {
          const clean = normalizeEmail(e);
          if (clean && SIMPLE_EMAIL_RE.test(clean) && !this.envEmails.has(clean)) {
            next.add(clean);
          }
        }
        this.dynamicEmails = next;
        const mongoUpdatedMs = doc.allowedEmailsUpdatedAt
          ? new Date(doc.allowedEmailsUpdatedAt).getTime()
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

  async ensureEmailRegistered(rawEmail: string): Promise<void> {
    await this.syncFromStorage(false);
    const clean = normalizeEmail(rawEmail);
    if (!clean || !SIMPLE_EMAIL_RE.test(clean)) return;
    if (this.envEmails.has(clean) || this.dynamicEmails.has(clean)) return;
    this.dynamicEmails.add(clean);
    await this.persistAll();
  }

  private async syncFromStorage(force = false): Promise<void> {
    if (!this.mongo.isConnected()) return;
    if (this.hydratedFromDb && !force) return;

    try {
      const localData = this.localStore.read();
      const localUpdatedMs = localData.allowedEmailsUpdatedAt
        ? Date.parse(localData.allowedEmailsUpdatedAt) || 0
        : 0;
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      const mongoEmails = doc && Array.isArray(doc.allowedEmails) ? doc.allowedEmails : [];
      const mongoUpdatedMs = doc?.allowedEmailsUpdatedAt
        ? new Date(doc.allowedEmailsUpdatedAt).getTime()
        : 0;
      // Se houver alteração local mais recente (feita offline) ou Mongo ainda não inicializado, promove local
      if (
        localUpdatedMs > mongoUpdatedMs ||
        (mongoUpdatedMs === 0 && mongoEmails.length === 0 && this.dynamicEmails.size > 0)
      ) {
        const sortedLocal = Array.from(this.dynamicEmails).sort();
        const promoteDate = localUpdatedMs > 0 ? new Date(localUpdatedMs) : new Date();
        void PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              allowedEmails: sortedLocal,
              allowedEmailsUpdatedAt: promoteDate,
            },
          },
          { upsert: true },
        ).catch(() => undefined);
        this.hydratedFromDb = true;
        return;
      }

      if (mongoUpdatedMs > 0 || (mongoEmails.length > 0 && localUpdatedMs === 0)) {
        const next = new Set<string>();
        for (const e of mongoEmails) {
          const clean = normalizeEmail(e);
          if (clean && SIMPLE_EMAIL_RE.test(clean) && !this.envEmails.has(clean)) {
            next.add(clean);
          }
        }
        this.dynamicEmails = next;
        this.persistLocal(mongoUpdatedMs > 0 ? new Date(mongoUpdatedMs).toISOString() : null);
      }
      this.hydratedFromDb = true;
    } catch {
      // Degradação graciosa: mantém conjunto local em memória
    }
  }

  private persistLocal(updatedAtIso?: string | null): void {
    this.localStore.patch({
      allowedEmails: Array.from(this.dynamicEmails).sort(),
      allowedEmailsUpdatedAt:
        updatedAtIso !== undefined ? updatedAtIso : new Date().toISOString(),
      dynamicOwnerEmail: this.dynamicOwnerEmail,
    });
  }

  private async persistAll(): Promise<void> {
    const now = new Date();
    const sorted = Array.from(this.dynamicEmails).sort();
    this.persistLocal(now.toISOString());
    if (this.mongo.isConnected()) {
      try {
        await PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          { $set: { allowedEmails: sorted, allowedEmailsUpdatedAt: now } },
          { upsert: true },
        );
        this.hydratedFromDb = true;
      } catch {
        // Já persistido no armazenamento local 0600 — degradação graciosa
      }
    }
  }

  async isEmailAllowed(email: string): Promise<boolean> {
    await this.syncFromStorage(false);
    const clean = normalizeEmail(email);
    if (this.envEmails.size === 0 && this.dynamicEmails.size === 0) {
      return true;
    }
    return this.envEmails.has(clean) || this.dynamicEmails.has(clean);
  }

  async list(
    pinStatusLookup?: (email: string) => EmailPinStatusLookup,
  ): Promise<AllowedEmailsResponse> {
    await this.syncFromStorage(true);

    const lookup = pinStatusLookup ?? (() => DEFAULT_PIN_STATUS);
    const localOwner = this.localOwnerLookup?.();
    const normalizedLocalOwner = localOwner ? normalizeEmail(localOwner) : null;
    const entries: AllowedEmailEntry[] = [];
    for (const email of Array.from(this.envEmails).sort()) {
      const pinStatus = lookup(email);
      entries.push({
        email,
        source: 'env',
        isOwner: true,
        removable: false,
        pinConfigured: pinStatus.pinConfigured,
        pinResetRequired: pinStatus.pinResetRequired,
        pinUpdatedAt: pinStatus.pinUpdatedAt,
        pinLockedUntil: pinStatus.pinLockedUntil,
        hasLocalPassword: Boolean(pinStatus.hasLocalPassword),
      });
    }
    for (const email of Array.from(this.dynamicEmails).sort()) {
      if (this.envEmails.has(email)) continue;
      const pinStatus = lookup(email);
      entries.push({
        email,
        source: 'panel',
        isOwner: this.isOwner(email),
        removable:
          (!normalizedLocalOwner || email !== normalizedLocalOwner) &&
          (!this.dynamicOwnerEmail || email !== this.dynamicOwnerEmail),
        pinConfigured: pinStatus.pinConfigured,
        pinResetRequired: pinStatus.pinResetRequired,
        pinUpdatedAt: pinStatus.pinUpdatedAt,
        pinLockedUntil: pinStatus.pinLockedUntil,
        hasLocalPassword: Boolean(pinStatus.hasLocalPassword),
      });
    }

    return {
      restrictionActive: entries.length > 0,
      emails: entries,
    };
  }

  async add(
    rawEmail: string,
    actorEmail?: string,
    pinStatusLookup?: (email: string) => EmailPinStatusLookup,
  ): Promise<AllowedEmailsResponse> {
    await this.syncFromStorage(true);
    const clean = normalizeEmail(rawEmail);
    if (!SIMPLE_EMAIL_RE.test(clean) || clean.length > 180) {
      throw new ValidationError('Endereço de e-mail inválido.');
    }
    if (this.envEmails.has(clean) || this.dynamicEmails.has(clean)) {
      throw new ValidationError(`O e-mail ${clean} já está na lista de autorizados.`);
    }
    if (this.dynamicEmails.size >= 50) {
      throw new ValidationError('Limite máximo de 50 e-mails dinâmicos atingido.');
    }

    // Anti-lockout: se a lista estava vazia e o operador adiciona outro e-mail, inclui automaticamente o próprio operador
    // e fixa-o como dynamicOwnerEmail para impedir que convidados passem a ter privilégio Owner
    if (this.envEmails.size === 0 && this.dynamicEmails.size === 0 && actorEmail) {
      const actor = normalizeEmail(actorEmail);
      if (actor && SIMPLE_EMAIL_RE.test(actor)) {
        if (!this.localOwnerLookup?.() && !this.devOwnerEmail && !this.dynamicOwnerEmail) {
          this.dynamicOwnerEmail = actor;
        }
        if (actor !== clean) {
          this.dynamicEmails.add(actor);
        }
      }
    }

    this.dynamicEmails.add(clean);
    await this.persistAll();
    return this.list(pinStatusLookup);
  }

  async remove(
    rawEmail: string,
    actorEmail: string,
    pinStatusLookup?: (email: string) => EmailPinStatusLookup,
  ): Promise<AllowedEmailsResponse> {
    await this.syncFromStorage(true);
    const clean = normalizeEmail(rawEmail);
    const actor = normalizeEmail(actorEmail);

    if (this.envEmails.has(clean)) {
      throw new ForbiddenError(
        `O e-mail principal ${clean} (definido no .env) é protegido contra remoção para evitar bloqueio de acesso.`,
      );
    }
    const localOwner = this.localOwnerLookup?.();
    if (localOwner && clean === normalizeEmail(localOwner)) {
      throw new ForbiddenError(
        `O e-mail Owner local ${clean} é protegido contra remoção para evitar bloqueio de acesso.`,
      );
    }
    if (this.dynamicOwnerEmail && clean === this.dynamicOwnerEmail) {
      throw new ForbiddenError(
        `O e-mail Owner principal ${clean} é protegido contra remoção para evitar bloqueio de acesso.`,
      );
    }
    if (clean === actor) {
      throw new ForbiddenError('Você não pode remover o seu próprio e-mail em sessão ativa.');
    }
    if (!this.dynamicEmails.has(clean)) {
      throw new NotFoundError(`E-mail ${clean} não encontrado na lista dinâmica.`);
    }

    this.dynamicEmails.delete(clean);
    await this.persistAll();
    return this.list(pinStatusLookup);
  }
}
