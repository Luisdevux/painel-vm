import crypto from 'node:crypto';

const VERSION_PREFIX = 'v1:';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

/**
 * Cofre simétrico AES-256-GCM derivado via HKDF-SHA256 a partir de uma chave mestra.
 * Usado para criptografar credenciais de integrações (Alertas, Cloudflare API, S3/R2, Registries)
 * em repouso no MongoDB Atlas e no fallback local protegido (chmod 0600).
 */
export class CryptoVault {
  private readonly key: Buffer;

  constructor(masterSecret: string) {
    if (!masterSecret || masterSecret.length < 16) {
      throw new Error('Master secret inválido para CryptoVault.');
    }
    this.key = Buffer.from(
      crypto.hkdfSync(
        'sha256',
        Buffer.from(masterSecret, 'utf8'),
        Buffer.from('vmcontrol-vault-salt-v1', 'utf8'),
        Buffer.from('aes-256-gcm-settings', 'utf8'),
        32,
      ),
    );
  }

  encryptJson(value: unknown): string {
    const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const combined = Buffer.concat([iv, authTag, ciphertext]);
    return `${VERSION_PREFIX}${combined.toString('base64')}`;
  }

  decryptJson<T>(encoded: string): T {
    if (!encoded.startsWith(VERSION_PREFIX)) {
      throw new Error('Formato de payload criptografado não suportado.');
    }
    const combined = Buffer.from(encoded.slice(VERSION_PREFIX.length), 'base64');
    if (combined.length < IV_LENGTH + AUTH_TAG_LENGTH + 1) {
      throw new Error('Payload criptografado corrompido ou truncado.');
    }
    const iv = combined.subarray(0, IV_LENGTH);
    const authTag = combined.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = combined.subarray(IV_LENGTH + AUTH_TAG_LENGTH);

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8')) as T;
  }
}

export function maskSecretValue(secret: string, keepHead = 4, keepTail = 4): string {
  const clean = secret.trim();
  if (!clean) return '';
  if (clean.length <= keepHead + keepTail + 2) {
    return `${clean.slice(0, 2)}••••`;
  }
  return `${clean.slice(0, keepHead)}••••${clean.slice(-keepTail)}`;
}

export function maskWebhookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length >= 2) {
      const last = segments[segments.length - 1] ?? '';
      return `${parsed.origin}/${segments.slice(0, -1).join('/')}/${maskSecretValue(last, 4, 4)}`;
    }
    return `${parsed.origin}/••••`;
  } catch {
    return maskSecretValue(rawUrl, 8, 4);
  }
}
