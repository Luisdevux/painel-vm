import fs from 'node:fs';
import path from 'node:path';
import type { PanelPreferences } from '@vmcontrol/shared';

export interface LocalUserPinEntry {
  pinHash: string | null;
  pinUpdatedAt: string | null;
  pinVersion: number;
  resetRequired: boolean;
}

export interface LocalAuthUserEntry {
  passwordHash: string;
  updatedAt: string;
  sessionVersion: number;
  isOwner: boolean;
}

export interface LocalSecurityData {
  pinHash: string | null;
  pinUpdatedAt: string | null;
  userPins?: Record<string, LocalUserPinEntry>;
  userPinsUpdatedAt?: string | null;
  localUsers?: Record<string, LocalAuthUserEntry>;
  localUsersUpdatedAt?: string | null;
  preferences?: Partial<PanelPreferences>;
  preferencesUpdatedAt?: string | null;
  allowedEmails?: string[];
  allowedEmailsUpdatedAt?: string | null;
  dynamicOwnerEmail?: string | null;
  encryptedVault?: Record<string, string>;
  encryptedVaultUpdatedAt?: string | null;
  mongoUriEncrypted?: string | null;
  mongoUriUpdatedAt?: string | null;
}

/**
 * Armazenamento local protegido (0600) usado como fallback caso o MongoDB Atlas
 * esteja temporariamente inacessível, garantindo que PINs pessoais, allowlist,
 * preferências e cofre criptografado continuem funcionais.
 */
export class LocalSecurityStore {
  constructor(private readonly filePath: string) {}

  read(): LocalSecurityData {
    try {
      if (!fs.existsSync(this.filePath)) {
        return this.emptyData();
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<LocalSecurityData>;
      const encryptedVault: Record<string, string> = {};
      if (raw.encryptedVault && typeof raw.encryptedVault === 'object') {
        for (const [k, v] of Object.entries(raw.encryptedVault)) {
          if (typeof v === 'string') encryptedVault[k] = v;
        }
      }
      const userPins: Record<string, LocalUserPinEntry> = {};
      if (raw.userPins && typeof raw.userPins === 'object') {
        for (const [email, entry] of Object.entries(raw.userPins)) {
          if (!entry || typeof entry !== 'object') continue;
          const cleanEmail = email.trim().toLowerCase();
          if (!cleanEmail) continue;
          userPins[cleanEmail] = {
            pinHash: typeof entry.pinHash === 'string' ? entry.pinHash : null,
            pinUpdatedAt: typeof entry.pinUpdatedAt === 'string' ? entry.pinUpdatedAt : null,
            pinVersion: typeof entry.pinVersion === 'number' && Number.isFinite(entry.pinVersion) ? entry.pinVersion : 0,
            resetRequired: Boolean(entry.resetRequired),
          };
        }
      }
      const localUsers: Record<string, LocalAuthUserEntry> = {};
      if (raw.localUsers && typeof raw.localUsers === 'object') {
        for (const [email, entry] of Object.entries(raw.localUsers)) {
          if (!entry || typeof entry !== 'object') continue;
          const cleanEmail = email.trim().toLowerCase();
          if (!cleanEmail || typeof entry.passwordHash !== 'string' || !entry.passwordHash) continue;
          localUsers[cleanEmail] = {
            passwordHash: entry.passwordHash,
            updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date(0).toISOString(),
            sessionVersion:
              typeof entry.sessionVersion === 'number' && Number.isFinite(entry.sessionVersion)
                ? entry.sessionVersion
                : 1,
            isOwner: Boolean(entry.isOwner),
          };
        }
      }
      return {
        pinHash: typeof raw.pinHash === 'string' ? raw.pinHash : null,
        pinUpdatedAt: typeof raw.pinUpdatedAt === 'string' ? raw.pinUpdatedAt : null,
        userPins,
        userPinsUpdatedAt: typeof raw.userPinsUpdatedAt === 'string' ? raw.userPinsUpdatedAt : null,
        localUsers,
        localUsersUpdatedAt:
          typeof raw.localUsersUpdatedAt === 'string' ? raw.localUsersUpdatedAt : null,
        preferences:
          raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : undefined,
        preferencesUpdatedAt:
          typeof raw.preferencesUpdatedAt === 'string' ? raw.preferencesUpdatedAt : null,
        allowedEmails: Array.isArray(raw.allowedEmails)
          ? raw.allowedEmails.filter((e): e is string => typeof e === 'string')
          : [],
        allowedEmailsUpdatedAt:
          typeof raw.allowedEmailsUpdatedAt === 'string' ? raw.allowedEmailsUpdatedAt : null,
        dynamicOwnerEmail:
          typeof raw.dynamicOwnerEmail === 'string' ? raw.dynamicOwnerEmail : null,
        encryptedVault,
        encryptedVaultUpdatedAt:
          typeof raw.encryptedVaultUpdatedAt === 'string' ? raw.encryptedVaultUpdatedAt : null,
        mongoUriEncrypted:
          typeof raw.mongoUriEncrypted === 'string' ? raw.mongoUriEncrypted : null,
        mongoUriUpdatedAt:
          typeof raw.mongoUriUpdatedAt === 'string' ? raw.mongoUriUpdatedAt : null,
      };
    } catch {
      return this.emptyData();
    }
  }

  private emptyData(): LocalSecurityData {
    return {
      pinHash: null,
      pinUpdatedAt: null,
      userPins: {},
      userPinsUpdatedAt: null,
      localUsers: {},
      localUsersUpdatedAt: null,
      preferences: undefined,
      preferencesUpdatedAt: null,
      allowedEmails: [],
      allowedEmailsUpdatedAt: null,
      dynamicOwnerEmail: null,
      encryptedVault: {},
      encryptedVaultUpdatedAt: null,
      mongoUriEncrypted: null,
      mongoUriUpdatedAt: null,
    };
  }

  /**
   * Atualiza apenas os campos fornecidos preservando atomicamente os demais domínios
   * (PINs, allowlist, preferências e cofre AES-256-GCM).
   */
  patch(partial: Partial<LocalSecurityData>): void {
    // Nunca sobrescreve um arquivo existente corrompido com dados vazios (protege PINs/vault local)
    if (fs.existsSync(this.filePath)) {
      try {
        JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      } catch (err) {
        try {
          fs.copyFileSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
        } catch {
          // noop
        }
        throw new Error(
          `Cofre local ${this.filePath} está corrompido; gravação abortada após backup de segurança (${err instanceof Error ? err.message : 'JSON inválido'}).`,
        );
      }
    }
    const existing = this.read();
    const merged: LocalSecurityData = {
      pinHash: partial.pinHash !== undefined ? partial.pinHash : existing.pinHash,
      pinUpdatedAt: partial.pinUpdatedAt !== undefined ? partial.pinUpdatedAt : existing.pinUpdatedAt,
      userPins: partial.userPins !== undefined ? partial.userPins : (existing.userPins ?? {}),
      userPinsUpdatedAt:
        partial.userPinsUpdatedAt !== undefined
          ? partial.userPinsUpdatedAt
          : (existing.userPinsUpdatedAt ?? null),
      localUsers:
        partial.localUsers !== undefined ? partial.localUsers : (existing.localUsers ?? {}),
      localUsersUpdatedAt:
        partial.localUsersUpdatedAt !== undefined
          ? partial.localUsersUpdatedAt
          : (existing.localUsersUpdatedAt ?? null),
      preferences: partial.preferences !== undefined ? partial.preferences : existing.preferences,
      preferencesUpdatedAt:
        partial.preferencesUpdatedAt !== undefined
          ? partial.preferencesUpdatedAt
          : (existing.preferencesUpdatedAt ?? null),
      allowedEmails:
        partial.allowedEmails !== undefined ? partial.allowedEmails : (existing.allowedEmails ?? []),
      allowedEmailsUpdatedAt:
        partial.allowedEmailsUpdatedAt !== undefined
          ? partial.allowedEmailsUpdatedAt
          : (existing.allowedEmailsUpdatedAt ?? null),
      dynamicOwnerEmail:
        partial.dynamicOwnerEmail !== undefined
          ? partial.dynamicOwnerEmail
          : (existing.dynamicOwnerEmail ?? null),
      encryptedVault:
        partial.encryptedVault !== undefined
          ? partial.encryptedVault
          : (existing.encryptedVault ?? {}),
      encryptedVaultUpdatedAt:
        partial.encryptedVaultUpdatedAt !== undefined
          ? partial.encryptedVaultUpdatedAt
          : (existing.encryptedVaultUpdatedAt ?? null),
      mongoUriEncrypted:
        partial.mongoUriEncrypted !== undefined
          ? partial.mongoUriEncrypted
          : (existing.mongoUriEncrypted ?? null),
      mongoUriUpdatedAt:
        partial.mongoUriUpdatedAt !== undefined
          ? partial.mongoUriUpdatedAt
          : (existing.mongoUriUpdatedAt ?? null),
    };
    this.writeRaw(merged);
  }

  write(data: LocalSecurityData): void {
    this.patch(data);
  }

  private writeRaw(merged: LocalSecurityData): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const payload = JSON.stringify(merged, null, 2);
    try {
      fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
      try {
        fs.chmodSync(tmpPath, 0o600);
      } catch {
        // Windows ignores POSIX chmod
      }
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // noop
      }
      fs.writeFileSync(this.filePath, payload, { encoding: 'utf8', mode: 0o600 });
    }
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Windows ignores POSIX chmod
    }
  }
}
