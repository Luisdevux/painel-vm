import crypto from 'node:crypto';
import type { SudoStatus } from '@vmcontrol/shared';
import {
  ForbiddenError,
  PinLockedError,
  PinNotConfiguredError,
  ValidationError,
} from '../../domain/errors/app-error.js';
import { PanelSettingModel } from '../../infrastructure/database/models/panel-setting.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';

const SCRYPT_KEY_LEN = 64;
const SCRYPT_OPTS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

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
  lockedUntilMs: number | null;
}

interface SudoTokenPayload {
  email: string;
  iat: number;
  exp: number;
}

export class SudoPinService {
  private readonly attempts = new Map<string, AttemptTracker>();
  private readonly actorLocks = new Map<string, Promise<unknown>>();
  private pinUpdatedAtMs = 0;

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
    private readonly ttlSeconds: number,
    private readonly mongo: MongoManager,
    private readonly localStore: LocalSecurityStore,
  ) {
    const local = this.localStore.read();
    if (local.pinUpdatedAt) {
      const parsed = Date.parse(local.pinUpdatedAt);
      if (Number.isFinite(parsed)) this.pinUpdatedAtMs = parsed;
    }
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
    if (!salt || !hashHex || !Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) {
      return false;
    }

    const expected = Buffer.from(hashHex, 'hex');
    const derived = await scryptDerive(pin, salt, expected.length, { N: n, r, p });
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  private async getStoredPinHash(): Promise<string | null> {
    const local = this.localStore.read();
    const localUpdatedMs = local.pinUpdatedAt ? Date.parse(local.pinUpdatedAt) || 0 : 0;

    if (this.mongo.isConnected()) {
      try {
        const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
        if (doc?.pinHash) {
          const mongoUpdatedMs = doc.pinUpdatedAt ? doc.pinUpdatedAt.getTime() : 0;
          // Se o fallback local foi alterado mais recentemente (ex.: troca offline), promove local para o Mongo
          if (local.pinHash && localUpdatedMs > mongoUpdatedMs) {
            this.pinUpdatedAtMs = Math.max(this.pinUpdatedAtMs, localUpdatedMs);
            void PanelSettingModel.findOneAndUpdate(
              { key: 'global' },
              { $set: { pinHash: local.pinHash, pinUpdatedAt: new Date(localUpdatedMs) } },
              { upsert: true },
            ).catch(() => undefined);
            return local.pinHash;
          }

          if (mongoUpdatedMs > this.pinUpdatedAtMs) {
            this.pinUpdatedAtMs = mongoUpdatedMs;
          }
          if (local.pinHash !== doc.pinHash) {
            this.localStore.write({
              pinHash: doc.pinHash,
              pinUpdatedAt: doc.pinUpdatedAt ? doc.pinUpdatedAt.toISOString() : new Date().toISOString(),
            });
          }
          return doc.pinHash;
        }
      } catch {
        // Fallback transparente para armazenamento local
      }
    }
    if (localUpdatedMs > this.pinUpdatedAtMs) {
      this.pinUpdatedAtMs = localUpdatedMs;
    }
    return local.pinHash;
  }

  private async persistPinHash(hash: string): Promise<void> {
    const now = new Date();
    this.pinUpdatedAtMs = now.getTime();
    this.localStore.write({ pinHash: hash, pinUpdatedAt: now.toISOString() });

    if (this.mongo.isConnected()) {
      try {
        await PanelSettingModel.findOneAndUpdate(
          { key: 'global' },
          { $set: { pinHash: hash, pinUpdatedAt: now } },
          { upsert: true, new: true },
        );
      } catch {
        // Já persistido no store local protegido
      }
    }
  }

  async isPinConfigured(): Promise<boolean> {
    const hash = await this.getStoredPinHash();
    return Boolean(hash);
  }

  async setupInitialPin(pin: string): Promise<void> {
    const existing = await this.getStoredPinHash();
    if (existing) {
      throw new ValidationError('O PIN já está configurado. Use a opção de alteração de PIN.');
    }
    const hash = await this.hashPin(pin);
    await this.persistPinHash(hash);
  }

  async changePin(actorKey: string, currentPin: string, newPin: string): Promise<void> {
    return this.withActorLock(actorKey, async () => {
      this.assertNotLocked(actorKey);
      const existing = await this.getStoredPinHash();
      if (!existing) {
        throw new PinNotConfiguredError();
      }
      const ok = await this.verifyPinHash(currentPin, existing);
      if (!ok) {
        this.recordFailure(actorKey);
        throw new ForbiddenError('PIN atual incorreto.');
      }
      this.attempts.delete(actorKey);
      const hash = await this.hashPin(newPin);
      await this.persistPinHash(hash);
    });
  }

  async unlock(actorKey: string, email: string, pin: string): Promise<{ token: string; status: SudoStatus }> {
    return this.withActorLock(actorKey, async () => {
      this.assertNotLocked(actorKey);

      const storedHash = await this.getStoredPinHash();
      if (!storedHash) {
        throw new PinNotConfiguredError();
      }

      const valid = await this.verifyPinHash(pin, storedHash);
      if (!valid) {
        this.recordFailure(actorKey);
        throw new ForbiddenError('PIN incorreto.');
      }

      this.attempts.delete(actorKey);
      const nowSec = Math.floor(Date.now() / 1000);
      const expSec = nowSec + this.ttlSeconds;
      const token = this.signToken({ email: email.toLowerCase(), iat: nowSec, exp: expSec });

      return {
        token,
        status: {
          active: true,
          expiresAt: new Date(expSec * 1000).toISOString(),
          ttlSeconds: this.ttlSeconds,
        },
      };
    });
  }

  verifySudoCookie(token: string | undefined, expectedEmail: string): SudoStatus {
    if (!token) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    const payload = this.parseAndVerifyToken(token);
    if (!payload) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    if (payload.email !== expectedEmail.toLowerCase()) {
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    }
    // Revoga imediatamente tokens emitidos antes da última troca de PIN
    const pinRevokeSec = Math.floor(this.pinUpdatedAtMs / 1000);
    if (pinRevokeSec > 0 && payload.iat < pinRevokeSec) {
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
        typeof parsed.exp !== 'number'
      ) {
        return null;
      }
      return { email: parsed.email, iat: parsed.iat, exp: parsed.exp };
    } catch {
      return null;
    }
  }

  private pruneExpiredAttempts(): void {
    const now = Date.now();
    for (const [k, tracker] of this.attempts.entries()) {
      if (tracker.lockedUntilMs && now >= tracker.lockedUntilMs) {
        this.attempts.delete(k);
      }
    }
    if (this.attempts.size > 500) {
      const oldestKey = this.attempts.keys().next().value;
      if (oldestKey) this.attempts.delete(oldestKey);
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
    const tracker = this.attempts.get(actorKey) ?? { failures: 0, lockedUntilMs: null };
    tracker.failures += 1;
    if (tracker.failures >= MAX_ATTEMPTS) {
      tracker.lockedUntilMs = Date.now() + LOCKOUT_MS;
    }
    this.attempts.set(actorKey, tracker);
  }
}
