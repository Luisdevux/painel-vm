import fs from 'node:fs';
import path from 'node:path';

export interface LocalSecurityData {
  pinHash: string | null;
  pinUpdatedAt: string | null;
  allowedEmails?: string[];
  allowedEmailsUpdatedAt?: string | null;
}

/**
 * Armazenamento local protegido (0600) usado como fallback caso o MongoDB Atlas
 * esteja temporariamente inacessível, garantindo que o PIN e a allowlist continuem funcionais.
 */
export class LocalSecurityStore {
  constructor(private readonly filePath: string) {}

  read(): LocalSecurityData {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { pinHash: null, pinUpdatedAt: null, allowedEmails: [], allowedEmailsUpdatedAt: null };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<LocalSecurityData>;
      return {
        pinHash: typeof raw.pinHash === 'string' ? raw.pinHash : null,
        pinUpdatedAt: typeof raw.pinUpdatedAt === 'string' ? raw.pinUpdatedAt : null,
        allowedEmails: Array.isArray(raw.allowedEmails)
          ? raw.allowedEmails.filter((e): e is string => typeof e === 'string')
          : [],
        allowedEmailsUpdatedAt:
          typeof raw.allowedEmailsUpdatedAt === 'string' ? raw.allowedEmailsUpdatedAt : null,
      };
    } catch {
      return { pinHash: null, pinUpdatedAt: null, allowedEmails: [], allowedEmailsUpdatedAt: null };
    }
  }

  write(data: LocalSecurityData): void {
    const existing = this.read();
    const merged: LocalSecurityData = {
      pinHash: data.pinHash,
      pinUpdatedAt: data.pinUpdatedAt,
      allowedEmails: data.allowedEmails ?? existing.allowedEmails ?? [],
      allowedEmailsUpdatedAt:
        data.allowedEmailsUpdatedAt !== undefined
          ? data.allowedEmailsUpdatedAt
          : (existing.allowedEmailsUpdatedAt ?? null),
    };
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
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
