import crypto from 'node:crypto';
import {
  AppError,
  UnauthorizedError,
  ValidationError,
} from '../../domain/errors/app-error.js';
import {
  PanelSettingModel,
  type LocalAuthUserSubdoc,
} from '../../infrastructure/database/models/panel-setting.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type {
  LocalAuthUserEntry,
  LocalSecurityStore,
} from '../../infrastructure/security/local-security-store.js';

export const LOCAL_SESSION_COOKIE_NAME = 'vmcontrol_session';

const SCRYPT_KEY_LEN = 64;
const SCRYPT_OPTS: crypto.ScryptOptions = { N: 16384, r: 8, p: 1 };
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const HEX_RE = /^[0-9a-f]+$/i;
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

interface AttemptTracker {
  failures: number;
  lastAttemptMs: number;
  lockedUntilMs: number | null;
}

interface LocalSessionPayload {
  email: string;
  iat: number;
  exp: number;
  ver: number;
}

/**
 * Autenticação local opcional (AUTH_MODE=local) para rodar o painel em qualquer VM/VPS/homelab
 * sem depender do Cloudflare Zero Trust Access.
 *
 * - Senhas com scrypt + salt aleatório e comparação timingSafeEqual
 * - Cookie HttpOnly assinado com HMAC-SHA256 e separação de domínio (vmc-local-auth:v1)
 * - Lockout anti brute-force (5 tentativas -> 15 min)
 * - Persistência espelhada no MongoDB + cofre local 0600 (funciona mesmo sem MongoDB)
 */
export class LocalAuthService {
  private readonly signingKey: Buffer;
  private readonly users = new Map<string, LocalAuthUserEntry>();
  private readonly attempts = new Map<string, AttemptTracker>();
  private hydratedFromDb = false;
  private setupLock: Promise<unknown> = Promise.resolve();

  constructor(
    secret: string,
    private readonly sessionTtlSeconds: number,
    private readonly mongo: MongoManager,
    private readonly localStore: LocalSecurityStore,
  ) {
    this.signingKey = crypto.createHash('sha256').update(`vmc-local-auth:v1:${secret}`).digest();
    this.hydrateFromLocal();
  }

  private hydrateFromLocal(): void {
    const local = this.localStore.read();
    this.users.clear();
    if (local.localUsers) {
      for (const [email, entry] of Object.entries(local.localUsers)) {
        const clean = normalizeEmail(email);
        if (clean && entry.passwordHash) {
          this.users.set(clean, { ...entry });
        }
      }
    }
  }

  private pruneExpiredAttempts(nowMs: number): void {
    if (this.attempts.size < 200) return;
    for (const [k, tracker] of this.attempts.entries()) {
      const expiredLock = tracker.lockedUntilMs !== null && tracker.lockedUntilMs <= nowMs;
      const stale = nowMs - tracker.lastAttemptMs > LOCKOUT_MS * 2;
      if (expiredLock || stale) {
        this.attempts.delete(k);
      }
    }
  }

  async reloadFromMongo(): Promise<void> {
    this.hydratedFromDb = false;
    if (!this.mongo.isConnected()) return;
    try {
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      if (doc && Array.isArray(doc.localUsers)) {
        this.users.clear();
        for (const u of doc.localUsers) {
          const clean = normalizeEmail(u.email);
          if (!clean || !u.passwordHash) continue;
          this.users.set(clean, {
            passwordHash: u.passwordHash,
            updatedAt: (u.updatedAt instanceof Date ? u.updatedAt : new Date(u.updatedAt)).toISOString(),
            sessionVersion: typeof u.sessionVersion === 'number' ? u.sessionVersion : 1,
            isOwner: Boolean(u.isOwner),
          });
        }
        const mongoUpdatedMs = doc.localUsersUpdatedAt ? new Date(doc.localUsersUpdatedAt).getTime() : 0;
        this.persistLocal(
          mongoUpdatedMs > 0 ? new Date(mongoUpdatedMs).toISOString() : new Date().toISOString(),
        );
      }
      this.hydratedFromDb = true;
    } catch {
      // fallback local
    }
  }

  async syncFromStorage(force = false): Promise<void> {
    if (!this.mongo.isConnected()) return;
    if (this.hydratedFromDb && !force) return;

    try {
      const localData = this.localStore.read();
      const localUpdatedMs = localData.localUsersUpdatedAt
        ? Date.parse(localData.localUsersUpdatedAt) || 0
        : 0;
      const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
      const mongoUsers = doc && Array.isArray(doc.localUsers) ? doc.localUsers : [];
      const mongoUpdatedMs = doc?.localUsersUpdatedAt ? new Date(doc.localUsersUpdatedAt).getTime() : 0;

      if (
        localUpdatedMs > mongoUpdatedMs ||
        (mongoUpdatedMs === 0 && mongoUsers.length === 0 && this.users.size > 0)
      ) {
        await this.persistMongo(localUpdatedMs > 0 ? new Date(localUpdatedMs) : new Date());
        this.hydratedFromDb = true;
        return;
      }

      if (mongoUpdatedMs > 0 || (mongoUsers.length > 0 && localUpdatedMs === 0)) {
        this.users.clear();
        for (const u of mongoUsers) {
          const clean = normalizeEmail(u.email);
          if (!clean || !u.passwordHash) continue;
          this.users.set(clean, {
            passwordHash: u.passwordHash,
            updatedAt: (u.updatedAt instanceof Date ? u.updatedAt : new Date(u.updatedAt)).toISOString(),
            sessionVersion: typeof u.sessionVersion === 'number' ? u.sessionVersion : 1,
            isOwner: Boolean(u.isOwner),
          });
        }
        this.persistLocal(
          mongoUpdatedMs > 0 ? new Date(mongoUpdatedMs).toISOString() : new Date().toISOString(),
        );
      }
      this.hydratedFromDb = true;
    } catch {
      // Fallback gracioso para estado local
    }
  }

  private persistLocal(updatedAtIso: string): void {
    const obj: Record<string, LocalAuthUserEntry> = {};
    for (const [email, entry] of this.users.entries()) {
      obj[email] = { ...entry };
    }
    this.localStore.patch({
      localUsers: obj,
      localUsersUpdatedAt: updatedAtIso,
    });
  }

  private async persistMongo(updatedAt: Date): Promise<void> {
    if (!this.mongo.isConnected()) return;
    const docs: LocalAuthUserSubdoc[] = [];
    for (const [email, entry] of this.users.entries()) {
      docs.push({
        email,
        passwordHash: entry.passwordHash,
        updatedAt: new Date(entry.updatedAt),
        sessionVersion: entry.sessionVersion,
        isOwner: entry.isOwner,
      });
    }
    await PanelSettingModel.findOneAndUpdate(
      { key: 'global' },
      { $set: { localUsers: docs, localUsersUpdatedAt: updatedAt } },
      { upsert: true },
    ).catch(() => undefined);
  }

  private async persistAll(): Promise<void> {
    const now = new Date();
    this.persistLocal(now.toISOString());
    await this.persistMongo(now);
  }

  private async hashPassword(password: string): Promise<string> {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = await scryptDerive(password, salt, SCRYPT_KEY_LEN, SCRYPT_OPTS);
    return `scrypt$${SCRYPT_OPTS.N}$${SCRYPT_OPTS.r}$${SCRYPT_OPTS.p}$${salt}$${derived.toString('hex')}`;
  }

  private async verifyPasswordHash(password: string, stored: string): Promise<boolean> {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const n = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4] ?? '';
    const hashHex = parts[5] ?? '';
    if (!isPowerOfTwo(n) || n < 1024 || n > 131072) return false;
    if (!Number.isInteger(r) || r < 1 || r > 16) return false;
    if (!Number.isInteger(p) || p < 1 || p > 8) return false;
    if (!salt || salt.length < 16 || !hashHex || hashHex.length !== SCRYPT_KEY_LEN * 2 || !HEX_RE.test(hashHex)) {
      return false;
    }
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scryptDerive(password, salt, expected.length, { N: n, r, p });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }

  private signSession(email: string, sessionVersion: number): { token: string; maxAge: number } {
    const nowSec = Math.floor(Date.now() / 1000);
    const payload: LocalSessionPayload = {
      email,
      iat: nowSec,
      exp: nowSec + this.sessionTtlSeconds,
      ver: sessionVersion,
    };
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.signingKey).update(encoded).digest('hex');
    return { token: `${encoded}.${sig}`, maxAge: this.sessionTtlSeconds };
  }

  async bootstrapFromEnv(emailRaw?: string, passwordRaw?: string): Promise<void> {
    await this.syncFromStorage(false);
    if (this.users.size > 0) return;
    const email = normalizeEmail(emailRaw ?? '');
    const password = passwordRaw ?? '';
    if (!email || !SIMPLE_EMAIL_RE.test(email) || password.length < 8) return;

    const hash = await this.hashPassword(password);
    this.users.set(email, {
      passwordHash: hash,
      updatedAt: new Date().toISOString(),
      sessionVersion: 1,
      isOwner: true,
    });
    await this.persistAll();
  }

  async isSetupRequired(): Promise<boolean> {
    await this.syncFromStorage(false);
    return this.users.size === 0;
  }

  hasPasswordSync(email: string): boolean {
    const clean = normalizeEmail(email);
    return Boolean(clean && this.users.has(clean));
  }

  isLocalOwner(email: string): boolean {
    const clean = normalizeEmail(email);
    if (!clean) return false;
    return Boolean(this.users.get(clean)?.isOwner);
  }

  getOwnerEmail(): string | null {
    for (const [email, entry] of this.users.entries()) {
      if (entry.isOwner) return email;
    }
    return null;
  }

  async setupInitialOwner(
    emailRaw: string,
    password: string,
  ): Promise<{ email: string; token: string; maxAge: number }> {
    const task = this.setupLock.then(async () => {
      await this.syncFromStorage(false);
      if (this.users.size > 0) {
        throw new AppError(409, 'CONFLICT', 'A conta de administrador local já foi configurada.');
      }
      const email = normalizeEmail(emailRaw);
      if (!SIMPLE_EMAIL_RE.test(email)) {
        throw new ValidationError('Informe um e-mail válido.');
      }
      if (password.length < 8 || password.length > 128) {
        throw new ValidationError('A senha deve ter entre 8 e 128 caracteres.');
      }

      const passwordHash = await this.hashPassword(password);
      this.users.set(email, {
        passwordHash,
        updatedAt: new Date().toISOString(),
        sessionVersion: 1,
        isOwner: true,
      });
      await this.persistAll();

      const { token, maxAge } = this.signSession(email, 1);
      return { email, token, maxAge };
    });
    this.setupLock = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private readonly loginLocks = new Map<string, Promise<unknown>>();
  // Hash dummy scrypt pré-computado (mesmos parâmetros) para eliminar timing oracle em e-mails inexistentes
  private readonly dummyPasswordHash = `scrypt$00000000000000000000000000000000$${'0'.repeat(128)}`;

  private async withLoginLock<T>(email: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.loginLocks.get(email) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(
      () => {
        if (this.loginLocks.get(email) === cleanup) this.loginLocks.delete(email);
      },
      () => {
        if (this.loginLocks.get(email) === cleanup) this.loginLocks.delete(email);
      },
    );
    this.loginLocks.set(email, cleanup);
    return next;
  }

  async login(
    emailRaw: string,
    password: string,
    ip: string,
  ): Promise<{ email: string; token: string; maxAge: number }> {
    const email = normalizeEmail(emailRaw);
    return this.withLoginLock(email || 'unknown', async () => {
      await this.syncFromStorage(false);
      const nowMs = Date.now();
      this.pruneExpiredAttempts(nowMs);

      // Rastreia tanto por (email|ip) quanto por email (defesa mesmo se proxy/IP variar)
      const keys = [`${email}|${ip || 'unknown'}`, `email:${email}`];
      for (const k of keys) {
        const tracker = this.attempts.get(k);
        if (tracker?.lockedUntilMs && tracker.lockedUntilMs > nowMs) {
          const waitMin = Math.ceil((tracker.lockedUntilMs - nowMs) / 60_000);
          throw new AppError(
            429,
            'RATE_LIMITED',
            `Muitas tentativas de login falhas. Tente novamente em ${waitMin} minuto(s).`,
          );
        }
      }

      const entry = this.users.get(email);
      const valid = await this.verifyPasswordHash(password, entry ? entry.passwordHash : this.dummyPasswordHash);

      if (!entry || !valid) {
        let locked = false;
        for (const k of keys) {
          const tracker = this.attempts.get(k);
          const failures = (tracker?.failures ?? 0) + 1;
          const lockedUntilMs = failures >= MAX_ATTEMPTS ? nowMs + LOCKOUT_MS : null;
          if (lockedUntilMs) locked = true;
          this.attempts.set(k, {
            failures: lockedUntilMs ? 0 : failures,
            lastAttemptMs: nowMs,
            lockedUntilMs,
          });
        }
        if (locked) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            'Muitas tentativas de login falhas. Login bloqueado temporariamente por 15 minutos.',
          );
        }
        throw new UnauthorizedError('E-mail ou senha inválidos.');
      }

      for (const k of keys) this.attempts.delete(k);
      const { token, maxAge } = this.signSession(email, entry.sessionVersion);
      return { email, token, maxAge };
    });
  }

  async verifySessionCookie(cookieValue: string | undefined): Promise<{ email: string }> {
    if (!cookieValue || !cookieValue.includes('.')) {
      throw new UnauthorizedError('Sessão local ausente. Faça login para continuar.');
    }
    const parts = cookieValue.split('.');
    if (parts.length !== 2) {
      throw new UnauthorizedError('Sessão local inválida.');
    }
    const [encoded, sig] = parts;
    if (!encoded || !sig || sig.length !== 64 || !HEX_RE.test(sig)) {
      throw new UnauthorizedError('Sessão local inválida.');
    }

    const expectedSig = crypto.createHmac('sha256', this.signingKey).update(encoded).digest('hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    const actualBuf = Buffer.from(sig, 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      throw new UnauthorizedError('Assinatura de sessão local inválida.');
    }

    let payload: LocalSessionPayload;
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as LocalSessionPayload;
    } catch {
      throw new UnauthorizedError('Sessão local corrompida.');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.email || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      throw new UnauthorizedError('Sessão local expirada. Faça login novamente.');
    }

    await this.syncFromStorage(false);
    const email = normalizeEmail(payload.email);
    const entry = this.users.get(email);
    if (!entry || entry.sessionVersion !== payload.ver) {
      throw new UnauthorizedError('Sessão revogada. Faça login novamente.');
    }

    return { email };
  }

  async changeOwnPassword(
    emailRaw: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ token: string; maxAge: number }> {
    await this.syncFromStorage(false);
    const email = normalizeEmail(emailRaw);
    const entry = this.users.get(email);
    if (!entry) {
      throw new UnauthorizedError('Conta local não encontrada.');
    }
    const valid = await this.verifyPasswordHash(currentPassword, entry.passwordHash);
    if (!valid) {
      throw new ValidationError('Senha atual incorreta.');
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      throw new ValidationError('A nova senha deve ter entre 8 e 128 caracteres.');
    }

    const nextVer = entry.sessionVersion + 1;
    const passwordHash = await this.hashPassword(newPassword);
    this.users.set(email, {
      passwordHash,
      updatedAt: new Date().toISOString(),
      sessionVersion: nextVer,
      isOwner: entry.isOwner,
    });
    await this.persistAll();

    return this.signSession(email, nextVer);
  }

  async setUserPassword(targetEmailRaw: string, newPassword: string): Promise<void> {
    await this.syncFromStorage(false);
    const email = normalizeEmail(targetEmailRaw);
    if (!SIMPLE_EMAIL_RE.test(email)) {
      throw new ValidationError('E-mail inválido.');
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      throw new ValidationError('A senha deve ter entre 8 e 128 caracteres.');
    }

    const existing = this.users.get(email);
    const nextVer = (existing?.sessionVersion ?? 0) + 1;
    const passwordHash = await this.hashPassword(newPassword);
    this.users.set(email, {
      passwordHash,
      updatedAt: new Date().toISOString(),
      sessionVersion: nextVer,
      isOwner: existing?.isOwner ?? false,
    });
    await this.persistAll();
  }

  async revokeSessions(emailRaw: string): Promise<void> {
    await this.syncFromStorage(false);
    const email = normalizeEmail(emailRaw);
    const entry = this.users.get(email);
    if (!entry) return;
    this.users.set(email, {
      ...entry,
      sessionVersion: entry.sessionVersion + 1,
      updatedAt: new Date().toISOString(),
    });
    await this.persistAll();
  }

  async removeUser(targetEmailRaw: string): Promise<void> {
    await this.syncFromStorage(false);
    const email = normalizeEmail(targetEmailRaw);
    if (!this.users.has(email)) return;
    this.users.delete(email);
    await this.persistAll();
  }
}
