import crypto from 'node:crypto';
import type { SudoStatus } from '@vmcontrol/shared';
import {
  ForbiddenError,
  PinLockedError,
  PinNotConfiguredError,
  ValidationError,
} from '../../domain/errors/app-error.js';
import {
  PanelSettingModel,
  type UserPinSubdoc,
} from '../../infrastructure/database/models/panel-setting.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type {
  LocalSecurityStore,
  LocalUserPinEntry,
} from '../../infrastructure/security/local-security-store.js';

const SCRYPT_KEY_LEN = 64;
const SCRYPT_OPTS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const HEX_RE = /^[0-9a-f]+$/i;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

function scryptDerive(
  password: string,
  salt: string,
  keyLen: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keyLen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export const SUDO_COOKIE_NAME = 'vmcontrol_sudo';

interface AttemptTracker {
  failures: number;
  lastAttemptMs: number;
  lockedUntilMs: number | null;
}

interface SudoTokenPayload {
  email: string;
  iat: number;
  exp: number;
  ver: number;
}

export interface UserPinSummary {
  pinConfigured: boolean;
  pinResetRequired: boolean;
  pinUpdatedAt: string | null;
  pinLockedUntil: string | null;
}

export interface SudoPinOptions {
  isOwner?: (email: string) => boolean;
  getTtlSeconds?: () => number;
}

export class SudoPinService {
  private readonly attempts = new Map<string, AttemptTracker>();
  private readonly actorLocks = new Map<string, Promise<unknown>>();
  private userPins = new Map<string, LocalUserPinEntry>();
  private legacyPinHash: string | null = null;
  private legacyPinUpdatedAt: string | null = null;
  private hydratedFromDb = false;

  private async withActorLock<T>(actorKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.actorLocks.get(actorKey) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.actorLocks.set(actorKey, tail);
    try {
      return await next;
    } finally {
      if (this.actorLocks.get(actorKey) === tail) {
        this.actorLocks.delete(actorKey);
      }
    }
  }

  constructor(
    private readonly secret: string,
    private readonly defaultTtlSeconds: number,
    private readonly mongo: MongoManager,
    private readonly localStore: LocalSecurityStore,
    private readonly options: SudoPinOptions = {},
  ) {
    this.hydrateFromLocal();
  }

  private hydrateFromLocal(): void {
    const local = this.localStore.read();
    this.legacyPinHash = local.pinHash;
    this.legacyPinUpdatedAt = local.pinUpdatedAt;
    this.userPins = new Map();
    if (local.userPins) {
      for (const [email, entry] of Object.entries(local.userPins)) {
        const clean = normalizeEmail(email);
        if (!clean) continue;
        this.userPins.set(clean, { ...entry });
      }
    }
  }

  private isOwner(email: string): boolean {
    return this.options.isOwner ? this.options.isOwner(email) : true;
  }

  getEffectiveTtlSeconds(): number {
    const raw = this.options.getTtlSeconds ? this.options.getTtlSeconds() : this.defaultTtlSeconds;
    if (!Number.isFinite(raw) || raw < 1) return this.defaultTtlSeconds;
    return Math.floor(raw);
  }

  async hashPin(pin: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = await scryptDerive(pin, salt, SCRYPT_KEY_LEN, SCRYPT_OPTS);
    return `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
  }

  async verifyPinHash(pin: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const hashHex = parts[5];
    if (
      !salt ||
      salt.length < 8 ||
      salt.length > 128 ||
      !hashHex ||
      hashHex.length !== SCRYPT_KEY_LEN * 2 ||
      !HEX_RE.test(hashHex) ||
      !isPowerOfTwo(n) ||
      n < 1024 ||
      n > 131072 ||
      !Number.isInteger(r) ||
      r < 1 ||
      r > 32 ||
      !Number.isInteger(p) ||
      p < 1 ||
      p > 8
    ) {
      return false;
    }

    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length !== SCRYPT_KEY_LEN) return false;
    const derived = await scryptDerive(pin, salt, SCRYPT_KEY_LEN, { N: n, r, p });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  private serializeUserPinsForLocal(): Record<string, LocalUserPinEntry> {
    const out: Record<string, LocalUserPinEntry> = {};
    for (const [email, entry] of this.userPins.entries()) {
      out[email] = { ...entry };
    }
    return out;
  }

  private serializeUserPinsForMongo(updatedByMap?: Map<string, string | null>): UserPinSubdoc[] {
    const out: UserPinSubdoc[] = [];
    for (const [email, entry] of this.userPins.entries()) {
      out.push({
        email,
        pinHash: entry.pinHash,
        pinUpdatedAt: entry.pinUpdatedAt ? new Date(entry.pinUpdatedAt) : null,
        pinVersion: entry.pinVersion,
        resetRequired: entry.resetRequired,
        updatedBy: updatedByMap?.get(email) ?? null,
      });
    }
    return out;
  }

  async syncFromStorage(force = false): Promise<void> {
    if (!this.mongo.isConnected()) {
      this.hydrateFromLocal();
      return;
    }
    if (this.hydratedFromDb && !force) return;

    try {
      const local = this.localStore.read();
      const localPinsMs = local.userPinsUpdatedAt ? Date.parse(local.userPinsUpdatedAt) || 0 : 0;
      const localLegacyMs = local.pinUpdatedAt ? Date.parse(local.pinUpdatedAt) || 0 : 0;
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();

      const mongoPinsMs = doc?.userPinsUpdatedAt ? new Date(doc.userPinsUpdatedAt).getTime() : 0;
      const mongoLegacyMs = doc?.pinUpdatedAt ? new Date(doc.pinUpdatedAt).getTime() : 0;
      const mongoUserPins = Array.isArray(doc?.userPins) ? doc.userPins : [];

      // Sincroniza PIN legado (para migração transparente do Owner no primeiro acesso)
      if (local.pinHash && localLegacyMs > mongoLegacyMs) {
        this.legacyPinHash = local.pinHash;
        this.legacyPinUpdatedAt = local.pinUpdatedAt;
      } else if (doc?.pinHash) {
        this.legacyPinHash = doc.pinHash;
        this.legacyPinUpdatedAt = doc.pinUpdatedAt ? new Date(doc.pinUpdatedAt).toISOString() : null;
      } else if (doc && doc.pinHash === null && mongoPinsMs >= localLegacyMs && mongoUserPins.length > 0) {
        this.legacyPinHash = null;
        this.legacyPinUpdatedAt = null;
      }

      // Sincroniza mapa de PINs pessoais por e-mail
      if (localPinsMs > mongoPinsMs || (mongoPinsMs === 0 && mongoUserPins.length === 0 && this.userPins.size > 0)) {
        const promoteDate = localPinsMs > 0 ? new Date(localPinsMs) : new Date();
        void PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              pinHash: this.legacyPinHash,
              pinUpdatedAt: this.legacyPinUpdatedAt ? new Date(this.legacyPinUpdatedAt) : null,
              userPins: this.serializeUserPinsForMongo(),
              userPinsUpdatedAt: promoteDate,
            },
          },
          { upsert: true },
        ).catch(() => undefined);
        this.hydratedFromDb = true;
        return;
      }

      if (mongoPinsMs > 0 || (mongoUserPins.length > 0 && localPinsMs === 0)) {
        const next = new Map<string, LocalUserPinEntry>();
        for (const item of mongoUserPins) {
          const clean = normalizeEmail(item.email);
          if (!clean) continue;
          next.set(clean, {
            pinHash: typeof item.pinHash === 'string' ? item.pinHash : null,
            pinUpdatedAt: item.pinUpdatedAt ? new Date(item.pinUpdatedAt).toISOString() : null,
            pinVersion: typeof item.pinVersion === 'number' && Number.isFinite(item.pinVersion) ? item.pinVersion : 1,
            resetRequired: Boolean(item.resetRequired),
          });
        }
        this.userPins = next;
        this.localStore.patch({
          pinHash: this.legacyPinHash,
          pinUpdatedAt: this.legacyPinUpdatedAt,
          userPins: this.serializeUserPinsForLocal(),
          userPinsUpdatedAt: mongoPinsMs > 0 ? new Date(mongoPinsMs).toISOString() : null,
        });
      }
      this.hydratedFromDb = true;
    } catch {
      // Fallback transparente para cache local 0600
      this.hydrateFromLocal();
    }
  }

  async reloadFromMongo(): Promise<void> {
    this.hydratedFromDb = false;
    if (!this.mongo.isConnected()) return;
    try {
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      if (doc) {
        this.legacyPinHash = typeof doc.pinHash === 'string' ? doc.pinHash : null;
        this.legacyPinUpdatedAt = doc.pinUpdatedAt ? new Date(doc.pinUpdatedAt).toISOString() : null;
        if (Array.isArray(doc.userPins)) {
          const next = new Map<string, LocalUserPinEntry>();
          for (const item of doc.userPins) {
            const clean = normalizeEmail(item.email);
            if (!clean) continue;
            next.set(clean, {
              pinHash: typeof item.pinHash === 'string' ? item.pinHash : null,
              pinUpdatedAt: item.pinUpdatedAt ? new Date(item.pinUpdatedAt).toISOString() : null,
              pinVersion:
                typeof item.pinVersion === 'number' && Number.isFinite(item.pinVersion)
                  ? item.pinVersion
                  : 1,
              resetRequired: Boolean(item.resetRequired),
            });
          }
          this.userPins = next;
          const mongoPinsMs = doc.userPinsUpdatedAt ? new Date(doc.userPinsUpdatedAt).getTime() : 0;
          this.localStore.patch({
            pinHash: this.legacyPinHash,
            pinUpdatedAt: this.legacyPinUpdatedAt,
            userPins: this.serializeUserPinsForLocal(),
            userPinsUpdatedAt:
              mongoPinsMs > 0 ? new Date(mongoPinsMs).toISOString() : new Date().toISOString(),
          });
        }
      }
      this.hydratedFromDb = true;
    } catch {
      this.hydrateFromLocal();
    }
  }

  private async persistUserPins(updatedByMap?: Map<string, string | null>): Promise<void> {
    const now = new Date();
    this.localStore.patch({
      pinHash: this.legacyPinHash,
      pinUpdatedAt: this.legacyPinUpdatedAt,
      userPins: this.serializeUserPinsForLocal(),
      userPinsUpdatedAt: now.toISOString(),
    });

    if (this.mongo.isConnected()) {
      try {
        await PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              pinHash: this.legacyPinHash,
              pinUpdatedAt: this.legacyPinUpdatedAt ? new Date(this.legacyPinUpdatedAt) : null,
              userPins: this.serializeUserPinsForMongo(updatedByMap),
              userPinsUpdatedAt: now,
            },
          },
          { upsert: true, new: true },
        );
        this.hydratedFromDb = true;
      } catch {
        // Já persistido no store local protegido
      }
    }
  }

  private resolveUserPinState(email: string): {
    entry: LocalUserPinEntry | null;
    inheritedFromLegacy: boolean;
  } {
    const clean = normalizeEmail(email);
    const direct = this.userPins.get(clean);
    if (direct) {
      return { entry: direct, inheritedFromLegacy: false };
    }
    if (this.legacyPinHash && this.isOwner(clean)) {
      return {
        entry: {
          pinHash: this.legacyPinHash,
          pinUpdatedAt: this.legacyPinUpdatedAt,
          pinVersion: 0,
          resetRequired: false,
        },
        inheritedFromLegacy: true,
      };
    }
    return { entry: null, inheritedFromLegacy: false };
  }

  getUserPinSummarySync(email: string): UserPinSummary {
    this.pruneExpiredAttempts();
    const clean = normalizeEmail(email);
    const { entry } = this.resolveUserPinState(clean);
    const tracker = this.attempts.get(clean);
    const lockedUntil =
      tracker?.lockedUntilMs && tracker.lockedUntilMs > Date.now()
        ? new Date(tracker.lockedUntilMs).toISOString()
        : null;

    return {
      pinConfigured: Boolean(entry?.pinHash),
      pinResetRequired: Boolean(entry?.resetRequired && !entry?.pinHash),
      pinUpdatedAt: entry?.pinUpdatedAt ?? null,
      pinLockedUntil: lockedUntil,
    };
  }

  async getUserPinSummary(email: string): Promise<UserPinSummary> {
    await this.syncFromStorage(false);
    return this.getUserPinSummarySync(email);
  }

  async isPinConfigured(email: string): Promise<boolean> {
    await this.syncFromStorage(false);
    const { entry } = this.resolveUserPinState(email);
    return Boolean(entry?.pinHash);
  }

  async setupInitialPin(email: string, pin: string): Promise<void> {
    const clean = normalizeEmail(email);
    return this.withActorLock(clean, async () => {
      await this.syncFromStorage(true);
      const { entry } = this.resolveUserPinState(clean);
      if (entry?.pinHash) {
        throw new ValidationError('Seu PIN pessoal já está configurado. Use a opção de alteração de PIN.');
      }
      const hash = await this.hashPin(pin);
      const nextVersion = (entry?.pinVersion ?? 0) + 1;
      this.userPins.set(clean, {
        pinHash: hash,
        pinUpdatedAt: new Date().toISOString(),
        pinVersion: nextVersion,
        resetRequired: false,
      });
      this.attempts.delete(clean);
      await this.persistUserPins(new Map([[clean, clean]]));
    });
  }

  async changePin(email: string, currentPin: string, newPin: string): Promise<void> {
    const clean = normalizeEmail(email);
    return this.withActorLock(clean, async () => {
      this.assertNotLocked(clean);
      await this.syncFromStorage(true);
      const { entry, inheritedFromLegacy } = this.resolveUserPinState(clean);
      if (!entry?.pinHash) {
        throw new PinNotConfiguredError();
      }
      const ok = await this.verifyPinHash(currentPin, entry.pinHash);
      if (!ok) {
        this.recordFailure(clean);
        throw new ForbiddenError('PIN atual incorreto.');
      }
      this.attempts.delete(clean);
      const hash = await this.hashPin(newPin);
      const nextVersion = (entry.pinVersion ?? 0) + 1;
      this.userPins.set(clean, {
        pinHash: hash,
        pinUpdatedAt: new Date().toISOString(),
        pinVersion: nextVersion,
        resetRequired: false,
      });
      if (inheritedFromLegacy) {
        this.legacyPinHash = null;
        this.legacyPinUpdatedAt = null;
      }
      await this.persistUserPins(new Map([[clean, clean]]));
    });
  }

  async unlock(email: string, pin: string): Promise<{ token: string; status: SudoStatus }> {
    const clean = normalizeEmail(email);
    return this.withActorLock(clean, async () => {
      this.assertNotLocked(clean);
      await this.syncFromStorage(true);

      const { entry, inheritedFromLegacy } = this.resolveUserPinState(clean);
      if (!entry?.pinHash) {
        throw new PinNotConfiguredError();
      }

      const valid = await this.verifyPinHash(pin, entry.pinHash);
      if (!valid) {
        this.recordFailure(clean);
        throw new ForbiddenError('PIN incorreto.');
      }

      this.attempts.delete(clean);
      let pinVersion = entry.pinVersion;

      // Promove transparentemente o PIN legado para o registro pessoal do Owner no primeiro unlock
      if (inheritedFromLegacy) {
        pinVersion = 1;
        this.userPins.set(clean, {
          pinHash: entry.pinHash,
          pinUpdatedAt: entry.pinUpdatedAt ?? new Date().toISOString(),
          pinVersion,
          resetRequired: false,
        });
        this.legacyPinHash = null;
        this.legacyPinUpdatedAt = null;
        await this.persistUserPins(new Map([[clean, clean]]));
      }

      const ttlSeconds = this.getEffectiveTtlSeconds();
      const nowSec = Math.floor(Date.now() / 1000);
      const expSec = nowSec + ttlSeconds;
      const token = this.signToken({
        email: clean,
        iat: nowSec,
        exp: expSec,
        ver: pinVersion,
      });

      return {
        token,
        status: {
          active: true,
          expiresAt: new Date(expSec * 1000).toISOString(),
          ttlSeconds,
        },
      };
    });
  }

  async resetUserPin(targetEmail: string, actorEmail: string): Promise<void> {
    const clean = normalizeEmail(targetEmail);
    const actor = normalizeEmail(actorEmail);
    return this.withActorLock(clean, async () => {
      await this.syncFromStorage(true);
      const existing = this.userPins.get(clean);
      const nextVersion = (existing?.pinVersion ?? 0) + 1;
      this.userPins.set(clean, {
        pinHash: null,
        pinUpdatedAt: new Date().toISOString(),
        pinVersion: nextVersion,
        resetRequired: true,
      });
      if (this.legacyPinHash && this.isOwner(clean)) {
        this.legacyPinHash = null;
        this.legacyPinUpdatedAt = null;
      }
      this.attempts.delete(clean);
      await this.persistUserPins(new Map([[clean, actor]]));
    });
  }

  async removeUserPin(targetEmail: string): Promise<void> {
    const clean = normalizeEmail(targetEmail);
    return this.withActorLock(clean, async () => {
      await this.syncFromStorage(true);
      this.attempts.delete(clean);
      if (this.userPins.delete(clean)) {
        await this.persistUserPins();
      }
    });
  }

  async verifySudoCookieAsync(token: string | undefined, expectedEmail: string): Promise<SudoStatus> {
    if (!token) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    await this.syncFromStorage(false);
    return this.verifySudoCookie(token, expectedEmail);
  }

  verifySudoCookie(token: string | undefined, expectedEmail: string): SudoStatus {
    if (!token) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    const payload = this.parseAndVerifyToken(token);
    if (!payload) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    const clean = normalizeEmail(expectedEmail);
    if (payload.email !== clean) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    const { entry } = this.resolveUserPinState(clean);
    if (!entry || !entry.pinHash || entry.resetRequired) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    // Revoga imediatamente tokens emitidos antes de troca ou reset de PIN (mesmo dentro do mesmo segundo)
    if (payload.ver !== entry.pinVersion) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const remaining = payload.exp - nowSec;
    if (remaining <= 0) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    return {
      active: true,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      ttlSeconds: remaining,
    };
  }

  private signToken(payload: SudoTokenPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  private parseAndVerifyToken(token: string): SudoTokenPayload | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;

    const expectedSig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SudoTokenPayload>;
      if (
        typeof parsed.email !== 'string' ||
        typeof parsed.iat !== 'number' ||
        typeof parsed.exp !== 'number' ||
        typeof parsed.ver !== 'number'
      ) {
        return null;
      }
      return { email: parsed.email, iat: parsed.iat, exp: parsed.exp, ver: parsed.ver };
    } catch {
      return null;
    }
  }

  private pruneExpiredAttempts(): void {
    const now = Date.now();
    for (const [k, tracker] of this.attempts.entries()) {
      if (tracker.lockedUntilMs && now >= tracker.lockedUntilMs) {
        this.attempts.delete(k);
      } else if (!tracker.lockedUntilMs && now - tracker.lastAttemptMs >= LOCKOUT_MS) {
        this.attempts.delete(k);
      }
    }
    if (this.attempts.size > 500) {
      // Nunca descarta bloqueios ativos: evicta apenas registros desbloqueados mais antigos
      for (const [k, tracker] of this.attempts.entries()) {
        if (!tracker.lockedUntilMs) {
          this.attempts.delete(k);
          if (this.attempts.size <= 500) break;
        }
      }
    }
  }

  private assertNotLocked(actorKey: string): void {
    this.pruneExpiredAttempts();
    const tracker = this.attempts.get(actorKey);
    if (!tracker || !tracker.lockedUntilMs) return;
    const now = Date.now();
    if (now < tracker.lockedUntilMs) {
      throw new PinLockedError(Math.ceil((tracker.lockedUntilMs - now) / 1000));
    }
    this.attempts.delete(actorKey);
  }

  private recordFailure(actorKey: string): void {
    this.pruneExpiredAttempts();
    const now = Date.now();
    const tracker = this.attempts.get(actorKey) ?? {
      failures: 0,
      lastAttemptMs: now,
      lockedUntilMs: null,
    };
    tracker.failures += 1;
    tracker.lastAttemptMs = now;
    if (tracker.failures >= MAX_ATTEMPTS) {
      tracker.lockedUntilMs = now + LOCKOUT_MS;
    }
    this.attempts.set(actorKey, tracker);
  }
}
