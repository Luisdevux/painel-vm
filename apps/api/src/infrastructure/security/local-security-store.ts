import fs from 'node:fs';
import path from 'node:path';

export interface LocalSecurityData {
  pinHash: string | null;
  pinUpdatedAt: string | null;
}

/**
 * Armazenamento local protegido (0600) usado como fallback caso o MongoDB Atlas
 * esteja temporariamente inacessível, garantindo que o PIN continue funcional.
 */
export class LocalSecurityStore {
  constructor(private readonly filePath: string) {}

  read(): LocalSecurityData {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { pinHash: null, pinUpdatedAt: null };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<LocalSecurityData>;
      return {
        pinHash: typeof raw.pinHash === 'string' ? raw.pinHash : null,
        pinUpdatedAt: typeof raw.pinUpdatedAt === 'string' ? raw.pinUpdatedAt : null,
      };
    } catch {
      return { pinHash: null, pinUpdatedAt: null };
    }
  }

  write(data: LocalSecurityData): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // Windows ignores POSIX chmod
    }
  }
}
