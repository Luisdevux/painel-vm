import fs from 'node:fs';
import path from 'node:path';

export interface LocalSecurityData {
  pinHash: string | null;
  pinUpdatedAt: string | null;
  allowedEmails?: string[];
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
        return { pinHash: null, pinUpdatedAt: null, allowedEmails: [] };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<LocalSecurityData>;
      return {
        pinHash: typeof raw.pinHash === 'string' ? raw.pinHash : null,
        pinUpdatedAt: typeof raw.pinUpdatedAt === 'string' ? raw.pinUpdatedAt : null,
        allowedEmails: Array.isArray(raw.allowedEmails)
          ? raw.allowedEmails.filter((e): e is string => typeof e === 'string')
          : [],
      };
    } catch {
      return { pinHash: null, pinUpdatedAt: null, allowedEmails: [] };
    }
  }

  write(data: LocalSecurityData): void {
    const existing = this.read();
    const merged: LocalSecurityData = {
      pinHash: data.pinHash,
      pinUpdatedAt: data.pinUpdatedAt,
      allowedEmails: data.allowedEmails ?? existing.allowedEmails ?? [],
    };
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.filePath, JSON.stringify(merged, null, 2), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Windows ignores POSIX chmod
    }
  }
}
