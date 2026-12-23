import crypto from 'node:crypto';
import https from 'node:https';
import { AppError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeHealthCheckUrl, assertSafeResolvedUrl } from '../../domain/policies/url-policy.js';

const S3_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

function mapS3HttpError(status: number, detail: string): AppError {
  const msg = `S3 HTTP ${status}: ${detail}`;
  if (status === 404) return new NotFoundError(msg);
  if (status === 400) return new ValidationError(msg);
  return new AppError(502, 'COMMAND_FAILED', msg);
}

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
  allowInsecureTls?: boolean;
}

export interface S3ListedObject {
  key: string;
  sizeBytes: number;
  lastModified: string | null;
  etag?: string | null;
}

export interface S3ListPageResult {
  folders: string[];
  objects: S3ListedObject[];
  isTruncated: boolean;
  nextContinuationToken: string | null;
}

export interface S3ObjectHeadInfo {
  sizeBytes: number;
  contentType: string;
  etag: string | null;
  lastModified: string | null;
  customMetadata: Record<string, string>;
}

/**
 * Normaliza endpoint (aceita hostname puro, host:porta ou URL completa) + flag SSL + porta opcional.
 */
export function resolveS3EndpointUrl(
  rawEndpoint: string,
  useSsl = true,
  port?: number | null,
): string {
  const trimmed = rawEndpoint.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new ValidationError('Informe o endpoint do servidor S3 / Garage.');
  }
  const hasScheme = /^https?:\/\//i.test(trimmed);
  const candidate = hasScheme ? trimmed : `${useSsl ? 'https' : 'http'}://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new ValidationError('Endpoint S3 inválido. Use um host (ex.: s3.exemplo.com) ou URL completa.');
  }
  parsed.protocol = useSsl ? 'https:' : 'http:';
  if (port !== undefined && port !== null) {
    const isDefaultPort =
      (parsed.protocol === 'https:' && port === 443) ||
      (parsed.protocol === 'http:' && port === 80);
    parsed.port = isDefaultPort ? '' : String(port);
  }
  const normalized = parsed.toString().replace(/\/+$/, '');
  assertSafeHealthCheckUrl(normalized);
  return normalized;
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

function safeCodePoint(num: number): string {
  if (!Number.isInteger(num) || num < 0 || num > 0x10ffff) return '';
  return String.fromCodePoint(num);
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => safeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeCodePoint(Number.parseInt(dec, 10)))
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
    const etagMatch = /<ETag>([\s\S]*?)<\/ETag>/.exec(block);
    if (!keyMatch?.[1]) continue;
    const item: S3ListedObject = {
      key: decodeXmlEntities(keyMatch[1]),
      sizeBytes: Number.parseInt(sizeMatch?.[1] ?? '0', 10) || 0,
      lastModified: modMatch?.[1]?.trim() ?? null,
    };
    if (etagMatch?.[1]) {
      item.etag = decodeXmlEntities(etagMatch[1].trim()).replace(/^"+|"+$/g, '');
    }
    results.push(item);
  }
  return results;
}

export function parseS3CommonPrefixesXml(xml: string): string[] {
  const prefixes: string[] = [];
  const blockRe = /<CommonPrefixes>([\s\S]*?)<\/CommonPrefixes>/g;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const prefMatch = /<Prefix>([\s\S]*?)<\/Prefix>/.exec(block);
    if (prefMatch?.[1]) {
      prefixes.push(decodeXmlEntities(prefMatch[1]));
    }
  }
  return prefixes;
}

export function parseS3ListBucketsXml(xml: string): string[] {
  const names: string[] = [];
  const blockRe = /<Bucket>([\s\S]*?)<\/Bucket>/g;
  let match: RegExpExecArray | null;
  while ((match = blockRe.exec(xml)) !== null) {
    const block = match[1] ?? '';
    const nameMatch = /<Name>([\s\S]*?)<\/Name>/.exec(block);
    if (nameMatch?.[1]) {
      names.push(decodeXmlEntities(nameMatch[1].trim()));
    }
  }
  return names.sort((a, b) => a.localeCompare(b));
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
    if (this.cfg.bucket && !S3_BUCKET_NAME_RE.test(this.cfg.bucket)) {
      throw new ValidationError('Nome de bucket S3 inválido.');
    }
  }

  buildSignedRequest(opts: {
    method: 'HEAD' | 'GET' | 'PUT' | 'DELETE';
    objectKey?: string;
    query?: Record<string, string>;
    body?: Buffer;
    contentType?: string;
    extraHeaders?: Record<string, string>;
    rootLevel?: boolean;
    now?: Date;
  }): { url: string; headers: Record<string, string> } {
    const endpointUrl = new URL(this.cfg.endpoint);
    const cleanKey = (opts.objectKey ?? '').replace(/^\/+/, '');
    const basePath = endpointUrl.pathname.replace(/\/+$/, '');

    let host = endpointUrl.host;
    let canonicalUri: string;
    if (opts.rootLevel) {
      canonicalUri = basePath ? encodeS3Path(basePath) : '/';
    } else if (this.cfg.forcePathStyle) {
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
    if (opts.extraHeaders) {
      for (const [k, v] of Object.entries(opts.extraHeaders)) {
        signHeaders[k.toLowerCase()] = v;
      }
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
    if (opts.extraHeaders) {
      for (const [k, v] of Object.entries(opts.extraHeaders)) {
        finalHeaders[k] = v;
      }
    }

    const url = `${endpointUrl.protocol}//${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
    return { url, headers: finalHeaders };
  }

  buildPresignedGetUrl(
    objectKey: string,
    expiresInSeconds = 900,
    now: Date = new Date(),
  ): { url: string; expiresAt: string } {
    const clampedExpires = Math.min(86400, Math.max(60, Math.round(expiresInSeconds)));
    const endpointUrl = new URL(this.cfg.endpoint);
    const cleanKey = objectKey.replace(/^\/+/, '');
    const basePath = endpointUrl.pathname.replace(/\/+$/, '');

    let host = endpointUrl.host;
    let canonicalUri: string;
    if (this.cfg.forcePathStyle) {
      const joined = `${basePath}/${this.cfg.bucket}/${cleanKey}`;
      canonicalUri = encodeS3Path(joined.startsWith('/') ? joined : `/${joined}`);
    } else {
      host = `${this.cfg.bucket}.${endpointUrl.host}`;
      const joined = `${basePath}/${cleanKey}`;
      canonicalUri = encodeS3Path(joined.startsWith('/') ? joined : `/${joined}`);
    }

    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const region = this.cfg.region || 'auto';
    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

    const queryParams: Record<string, string> = {
      'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
      'X-Amz-Credential': `${this.cfg.accessKeyId}/${credentialScope}`,
      'X-Amz-Date': amzDate,
      'X-Amz-Expires': String(clampedExpires),
      'X-Amz-SignedHeaders': 'host',
    };

    const canonicalQuery = Object.entries(queryParams)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
      .join('&');

    const canonicalRequest = [
      'GET',
      canonicalUri,
      canonicalQuery,
      `host:${host}\n`,
      'host',
      'UNSIGNED-PAYLOAD',
    ].join('\n');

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

    const url = `${endpointUrl.protocol}//${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
    const expiresAt = new Date(now.getTime() + clampedExpires * 1000).toISOString();
    return { url, expiresAt };
  }

  private async requestWithInsecureTls(
    url: string,
    method: 'HEAD' | 'GET' | 'PUT' | 'DELETE',
    headers: Record<string, string>,
    body: Buffer | undefined,
    timeoutMs: number,
  ): Promise<{ status: number; statusText: string; headers: Headers; body: Buffer }> {
    return new Promise((resolve, reject) => {
      const target = new URL(url);
      const req = https.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || 443,
          path: `${target.pathname}${target.search}`,
          method,
          headers: body
            ? { ...headers, 'Content-Length': String(body.length) }
            : headers,
          rejectUnauthorized: false,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', reject);
          res.on('aborted', () => reject(new Error('Conexão S3 interrompida durante a transferência.')));
          res.on('end', () => {
            const respHeaders = new Headers();
            for (const [k, v] of Object.entries(res.headers)) {
              if (Array.isArray(v)) respHeaders.set(k, v.join(', '));
              else if (v !== undefined) respHeaders.set(k, v);
            }
            resolve({
              status: res.statusCode ?? 500,
              statusText: res.statusMessage ?? '',
              headers: respHeaders,
              body: Buffer.concat(chunks),
            });
          });
        },
      );
      req.on('timeout', () => {
        req.destroy(new Error(`Timeout na requisição S3 (${timeoutMs}ms).`));
      });
      req.on('error', reject);
      if (body && body.length > 0) req.write(body);
      req.end();
    });
  }

  private async request(opts: {
    method: 'HEAD' | 'GET' | 'PUT' | 'DELETE';
    objectKey?: string;
    query?: Record<string, string>;
    body?: Buffer;
    contentType?: string;
    extraHeaders?: Record<string, string>;
    rootLevel?: boolean;
    timeoutMs?: number;
    discardBody?: boolean;
  }): Promise<{ headers: Headers; buffer: () => Promise<Buffer>; text: () => Promise<string> }> {
    const { url, headers } = this.buildSignedRequest(opts);
    await assertSafeResolvedUrl(url);
    const timeoutMs = opts.timeoutMs ?? 60_000;

    if (this.cfg.allowInsecureTls && url.startsWith('https://')) {
      let raw: { status: number; statusText: string; headers: Headers; body: Buffer };
      try {
        raw = await this.requestWithInsecureTls(url, opts.method, headers, opts.body, timeoutMs);
      } catch (err) {
        throw new AppError(
          502,
          'COMMAND_FAILED',
          `Falha de conexão S3: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
        );
      }
      if (raw.status >= 300 && raw.status < 400) {
        throw new AppError(502, 'COMMAND_FAILED', `S3 HTTP ${raw.status}: redirecionamento bloqueado por segurança.`);
      }
      if (raw.status < 200 || raw.status >= 300) {
        const errText = raw.body.toString('utf8');
        const msgMatch = /<Message>([\s\S]*?)<\/Message>/.exec(errText);
        const detail = msgMatch?.[1] ?? errText.slice(0, 200);
        throw mapS3HttpError(raw.status, detail || raw.statusText);
      }
      return {
        headers: raw.headers,
        buffer: async () => raw.body,
        text: async () => raw.body.toString('utf8'),
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    let timerOwnedByBody = false;
    try {
      let res: Response;
      try {
        res = await fetch(url, {
          method: opts.method,
          redirect: 'manual',
          headers,
          body: opts.body,
          signal: controller.signal,
        });
      } catch (err) {
        throw new AppError(
          502,
          'COMMAND_FAILED',
          `Falha de conexão S3: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
        );
      }
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        throw new AppError(502, 'COMMAND_FAILED', `S3 HTTP ${res.status}: redirecionamento bloqueado por segurança.`);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const msgMatch = /<Message>([\s\S]*?)<\/Message>/.exec(errText);
        const detail = msgMatch?.[1] ?? errText.slice(0, 200);
        throw mapS3HttpError(res.status, detail || res.statusText);
      }
      if (opts.method === 'HEAD' || opts.discardBody) {
        if (opts.method !== 'HEAD') {
          await res.body?.cancel().catch(() => undefined);
        }
        return {
          headers: res.headers,
          buffer: async () => Buffer.alloc(0),
          text: async () => '',
        };
      }
      timerOwnedByBody = true;
      return {
        headers: res.headers,
        buffer: async () => {
          try {
            return Buffer.from(await res.arrayBuffer());
          } finally {
            clearTimeout(timer);
          }
        },
        text: async () => {
          try {
            return await res.text();
          } finally {
            clearTimeout(timer);
          }
        },
      };
    } finally {
      if (!timerOwnedByBody) {
        clearTimeout(timer);
      }
    }
  }

  async headBucket(): Promise<void> {
    await this.request({ method: 'HEAD', timeoutMs: 15_000 });
  }

  async listBuckets(): Promise<string[]> {
    const res = await this.request({ method: 'GET', rootLevel: true, timeoutMs: 15_000 });
    const xml = await res.text();
    return parseS3ListBucketsXml(xml);
  }

  async createBucket(locationConstraint?: string): Promise<void> {
    const body = locationConstraint
      ? Buffer.from(
          `<CreateBucketConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><LocationConstraint>${locationConstraint}</LocationConstraint></CreateBucketConfiguration>`,
        )
      : undefined;
    await this.request({ method: 'PUT', body, timeoutMs: 25_000, discardBody: true });
  }

  async deleteBucket(): Promise<void> {
    await this.request({ method: 'DELETE', timeoutMs: 25_000, discardBody: true });
  }

  async listObjectsPage(opts?: {
    prefix?: string;
    delimiter?: string;
    continuationToken?: string;
    maxKeys?: number;
  }): Promise<S3ListPageResult> {
    const query: Record<string, string> = {
      'list-type': '2',
      'max-keys': String(Math.min(1000, Math.max(1, opts?.maxKeys ?? 500))),
    };
    if (opts?.prefix) query.prefix = opts.prefix;
    if (opts?.delimiter) query.delimiter = opts.delimiter;
    if (opts?.continuationToken) query['continuation-token'] = opts.continuationToken;

    const res = await this.request({ method: 'GET', query, timeoutMs: 25_000 });
    const xml = await res.text();
    const folders = parseS3CommonPrefixesXml(xml);
    const objects = parseS3ListObjectsXml(xml);
    const nextContinuationToken = parseNextContinuationToken(xml);
    return {
      folders,
      objects,
      isTruncated: Boolean(nextContinuationToken),
      nextContinuationToken,
    };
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

  async headObject(objectKey: string): Promise<S3ObjectHeadInfo> {
    const res = await this.request({
      method: 'HEAD',
      objectKey,
      timeoutMs: 15_000,
    });
    const customMetadata: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      if (key.toLowerCase().startsWith('x-amz-meta-')) {
        customMetadata[key.slice('x-amz-meta-'.length)] = value;
      }
    });
    const rawEtag = res.headers.get('etag');
    return {
      sizeBytes: Number.parseInt(res.headers.get('content-length') ?? '0', 10) || 0,
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      etag: rawEtag ? rawEtag.replace(/^"+|"+$/g, '') : null,
      lastModified: res.headers.get('last-modified') ?? null,
      customMetadata,
    };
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
      discardBody: true,
    });
  }

  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    const cleanSource = sourceKey.replace(/^\/+/, '');
    const copySource = `/${encodeRfc3986(this.cfg.bucket)}/${encodeS3Path(cleanSource)}`;
    const res = await this.request({
      method: 'PUT',
      objectKey: destinationKey,
      extraHeaders: {
        'x-amz-copy-source': copySource,
      },
      timeoutMs: 120_000,
    });
    const xml = await res.text();
    if (xml && /<Error[\s>]/i.test(xml)) {
      const msgMatch = /<Message>([\s\S]*?)<\/Message>/i.exec(xml);
      throw new AppError(
        502,
        'COMMAND_FAILED',
        `S3 CopyObject falhou (HTTP 200 com erro XML): ${msgMatch?.[1] ?? xml.slice(0, 200)}`,
      );
    }
  }

  async getObjectWithMeta(
    objectKey: string,
  ): Promise<{ buffer: Buffer; contentType: string; sizeBytes: number; etag: string | null }> {
    const res = await this.request({
      method: 'GET',
      objectKey,
      timeoutMs: 300_000,
    });
    const buffer = await res.buffer();
    const rawEtag = res.headers.get('etag');
    return {
      buffer,
      contentType: res.headers.get('content-type') || 'application/octet-stream',
      sizeBytes: buffer.length,
      etag: rawEtag ? rawEtag.replace(/^"+|"+$/g, '') : null,
    };
  }

  async getObject(objectKey: string): Promise<Buffer> {
    const { buffer } = await this.getObjectWithMeta(objectKey);
    return buffer;
  }

  async deleteObject(objectKey: string): Promise<void> {
    await this.request({
      method: 'DELETE',
      objectKey,
      timeoutMs: 25_000,
      discardBody: true,
    });
  }
}
