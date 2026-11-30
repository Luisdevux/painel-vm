import crypto from 'node:crypto';
import { ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeHealthCheckUrl } from '../../domain/policies/url-policy.js';

function scryptAsync(
  passphrase: string,
  salt: Buffer,
  keyLen: number,
  options: crypto.ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(passphrase, salt, keyLen, options, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

export interface S3ClientConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export interface S3ListedObject {
  key: string;
  sizeBytes: number;
  lastModified: string | null;
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeS3Path(rawPath: string): string {
  return rawPath
    .split('/')
    .map((seg) => encodeRfc3986(seg))
    .join('/');
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function parseS3ListObjectsXml(xml: string): S3ListedObject[] {
  const results: S3ListedObject[] = [];
  const blockRe = /<Contents>([\s\S]*?)<\/Contents>/g;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const sizeMatch = /<Size>(\d+)<\/Size>/.exec(block);
    const modMatch = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block);
    if (!keyMatch?.[1]) continue;
    results.push({
      key: decodeXmlEntities(keyMatch[1]),
      sizeBytes: Number.parseInt(sizeMatch?.[1] ?? '0', 10) || 0,
      lastModified: modMatch?.[1]?.trim() ?? null,
    });
  }
  return results;
}

function parseNextContinuationToken(xml: string): string | null {
  const isTruncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  if (!isTruncated) return null;
  const match = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml);
  return match?.[1] ? decodeXmlEntities(match[1].trim()) : null;
}

// --- Criptografia AES-256-GCM de artefatos de backup ---
const BACKUP_ENC_MAGIC = Buffer.from('VMCB1', 'ascii'); // 5 bytes

export function encryptBackupBuffer(plain: Buffer, passphrase: string): Buffer {
  if (!passphrase || passphrase.length < 6) {
    throw new ValidationError('Senha de criptografia de backup deve ter pelo menos 6 caracteres.');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BACKUP_ENC_MAGIC, salt, iv, tag, encrypted]);
}

export async function encryptBackupBufferAsync(plain: Buffer, passphrase: string): Promise<Buffer> {
  if (!passphrase || passphrase.length < 6) {
    throw new ValidationError('Senha de criptografia de backup deve ter pelo menos 6 caracteres.');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = await scryptAsync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([BACKUP_ENC_MAGIC, salt, iv, tag, encrypted]);
}

export function isEncryptedBackupBuffer(buf: Buffer): boolean {
  return buf.length >= 49 && buf.subarray(0, 5).equals(BACKUP_ENC_MAGIC);
}

export function decryptBackupBuffer(payload: Buffer, passphrase: string): Buffer {
  if (!isEncryptedBackupBuffer(payload)) {
    throw new ValidationError('Arquivo de backup não possui cabeçalho criptografado VMCB1.');
  }
  if (!passphrase) {
    throw new ValidationError('Senha de criptografia necessária para restaurar este backup.');
  }
  const salt = payload.subarray(5, 21);
  const iv = payload.subarray(21, 33);
  const tag = payload.subarray(33, 49);
  const ciphertext = payload.subarray(49);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new ValidationError('Senha de criptografia incorreta ou arquivo de backup corrompido.');
  }
}

export async function decryptBackupBufferAsync(payload: Buffer, passphrase: string): Promise<Buffer> {
  if (!isEncryptedBackupBuffer(payload)) {
    throw new ValidationError('Arquivo de backup não possui cabeçalho criptografado VMCB1.');
  }
  if (!passphrase) {
    throw new ValidationError('Senha de criptografia necessária para restaurar este backup.');
  }
  const salt = payload.subarray(5, 21);
  const iv = payload.subarray(21, 33);
  const tag = payload.subarray(33, 49);
  const ciphertext = payload.subarray(49);
  const key = await scryptAsync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new ValidationError('Senha de criptografia incorreta ou arquivo de backup corrompido.');
  }
}

/**
 * Cliente S3/R2/B2/MinIO ultraleve com AWS Signature Version 4 nativo (zero SDK pesado).
 */
export class S3SigV4Client {
  constructor(private readonly cfg: S3ClientConfig) {
    assertSafeHealthCheckUrl(this.cfg.endpoint);
  }

  buildSignedRequest(opts: {
    method: 'HEAD' | 'GET' | 'PUT' | 'DELETE';
    objectKey?: string;
    query?: Record<string, string>;
    body?: Buffer;
    contentType?: string;
    now?: Date;
  }): { url: string; headers: Record<string, string> } {
    const endpointUrl = new URL(this.cfg.endpoint);
    const cleanKey = (opts.objectKey ?? '').replace(/^\/+/, '');
    const basePath = endpointUrl.pathname.replace(/\/+$/, '');

    let host = endpointUrl.host;
    let canonicalUri: string;
    if (this.cfg.forcePathStyle) {
      const joined = cleanKey
        ? `${basePath}/${this.cfg.bucket}/${cleanKey}`
        : `${basePath}/${this.cfg.bucket}`;
      canonicalUri = encodeS3Path(joined.startsWith('/') ? joined : `/${joined}`);
    } else {
      host = `${this.cfg.bucket}.${endpointUrl.host}`;
      const joined = cleanKey ? `${basePath}/${cleanKey}` : `${basePath}/`;
      canonicalUri = encodeS3Path(joined.startsWith('/') ? joined : `/${joined}`);
    }

    // AWS SigV4 exige ordenação lexicográfica por codepoint ASCII (nunca localeCompare)
    const queryEntries = Object.entries(opts.query ?? {}).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const canonicalQuery = queryEntries
      .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
      .join('&');

    const now = opts.now ?? new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(opts.body ?? Buffer.alloc(0));

    const signHeaders: Record<string, string> = {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    };
    if (opts.contentType) {
      signHeaders['content-type'] = opts.contentType;
    }

    const sortedHeaderNames = Object.keys(signHeaders).sort();
    const canonicalHeaders = sortedHeaderNames
      .map((k) => `${k}:${signHeaders[k]!.trim()}\n`)
      .join('');
    const signedHeaders = sortedHeaderNames.join(';');

    const canonicalRequest = [
      opts.method,
      canonicalUri,
      canonicalQuery,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const region = this.cfg.region || 'auto';
    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${this.cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, 's3');
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto
      .createHmac('sha256', kSigning)
      .update(stringToSign, 'utf8')
      .digest('hex');

    const authorization = `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    const finalHeaders: Record<string, string> = {
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authorization,
    };
    if (opts.contentType) {
      finalHeaders['Content-Type'] = opts.contentType;
    }

    const url = `${endpointUrl.protocol}//${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
    return { url, headers: finalHeaders };
  }

  private async request(opts: {
    method: 'HEAD' | 'GET' | 'PUT' | 'DELETE';
    objectKey?: string;
    query?: Record<string, string>;
    body?: Buffer;
    contentType?: string;
    timeoutMs?: number;
  }): Promise<Response> {
    const { url, headers } = this.buildSignedRequest(opts);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 60_000);
    try {
      const res = await fetch(url, {
        method: opts.method,
        redirect: 'manual',
        headers,
        body: opts.body,
        signal: controller.signal,
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`S3 HTTP ${res.status}: redirecionamento bloqueado por segurança.`);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const msgMatch = /<Message>([\s\S]*?)<\/Message>/.exec(errText);
        const detail = msgMatch?.[1] ?? errText.slice(0, 200);
        throw new Error(`S3 HTTP ${res.status}: ${detail || res.statusText}`);
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async headBucket(): Promise<void> {
    await this.request({ method: 'HEAD', timeoutMs: 15_000 });
  }

  async listObjects(prefix?: string, maxKeys = 200): Promise<S3ListedObject[]> {
    const cap = Math.min(2000, Math.max(1, maxKeys));
    const all: S3ListedObject[] = [];
    let token: string | null = null;

    for (let page = 0; page < 10 && all.length < cap; page++) {
      const remaining = cap - all.length;
      const query: Record<string, string> = {
        'list-type': '2',
        'max-keys': String(Math.min(1000, remaining)),
      };
      if (prefix) query.prefix = prefix;
      if (token) query['continuation-token'] = token;

      const res = await this.request({ method: 'GET', query, timeoutMs: 25_000 });
      const xml = await res.text();
      all.push(...parseS3ListObjectsXml(xml));
      token = parseNextContinuationToken(xml);
      if (!token) break;
    }

    return all
      .slice(0, cap)
      .sort((a, b) => (b.lastModified ?? '').localeCompare(a.lastModified ?? ''));
  }

  async putObject(
    objectKey: string,
    body: Buffer,
    contentType = 'application/octet-stream',
  ): Promise<void> {
    await this.request({
      method: 'PUT',
      objectKey,
      body,
      contentType,
      timeoutMs: 300_000,
    });
  }

  async getObject(objectKey: string): Promise<Buffer> {
    const res = await this.request({
      method: 'GET',
      objectKey,
      timeoutMs: 300_000,
    });
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  async deleteObject(objectKey: string): Promise<void> {
    await this.request({
      method: 'DELETE',
      objectKey,
      timeoutMs: 25_000,
    });
  }
}
