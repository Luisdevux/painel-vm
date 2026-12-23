import crypto from 'node:crypto';
import type { Readable } from 'node:stream';
import type {
  BucketConnectionInput,
  BucketConnectionPublic,
  BucketFolderItem,
  BucketListObjectsResponse,
  BucketObjectItem,
  BucketObjectMetadata,
  BucketPresignResponse,
  BucketProvider,
  BucketTestConnectionInput,
  BucketTestConnectionResult,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, SudoRequiredError, ValidationError } from '../../domain/errors/app-error.js';
import { maskSecretValue } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import {
  S3SigV4Client,
  resolveS3EndpointUrl,
} from '../../infrastructure/storage/s3-sigv4.client.js';

interface StoredBucketConnection {
  id: string;
  name: string;
  provider: BucketProvider;
  endpoint: string;
  port: number | null;
  useSsl: boolean;
  publicUrl: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  allowInsecureTls: boolean;
  readOnly: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BucketConnectionRef {
  id: string;
  name: string;
  bucket: string;
  endpointUrl: string;
}

const VAULT_BUCKETS_KEY = 'buckets:connections';
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MiB por objeto
const MAX_PREVIEW_BYTES = 25 * 1024 * 1024; // 25 MiB para preview inline

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);
const TEXT_EXTS = new Set([
  'txt',
  'md',
  'json',
  'yaml',
  'yml',
  'xml',
  'csv',
  'log',
  'ini',
  'conf',
  'env',
  'toml',
  'html',
  'css',
  'js',
  'ts',
  'sql',
  'sh',
]);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'ogg', 'mov']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac']);
const SENSITIVE_PREVIEW_EXTS = new Set([
  'env',
  'key',
  'pem',
  'p12',
  'pfx',
  'sql',
  'json',
  'yaml',
  'yml',
  'toml',
  'ini',
  'conf',
  'sh',
]);

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  yaml: 'text/plain; charset=utf-8',
  yml: 'text/plain; charset=utf-8',
  toml: 'text/plain; charset=utf-8',
  ini: 'text/plain; charset=utf-8',
  conf: 'text/plain; charset=utf-8',
  sql: 'text/plain; charset=utf-8',
  html: 'text/plain; charset=utf-8', // servido como text/plain no preview por segurança XSS
  css: 'text/plain; charset=utf-8',
  js: 'text/plain; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  zip: 'application/zip',
  gz: 'application/gzip',
  tar: 'application/x-tar',
};

function getExtension(name: string): string | null {
  const base = name.split('/').pop() ?? name;
  const idx = base.lastIndexOf('.');
  if (idx <= 0 || idx === base.length - 1) return null;
  return base.slice(idx + 1).toLowerCase();
}

function classifyPreviewKind(ext: string | null): BucketObjectItem['previewKind'] {
  if (!ext) return 'none';
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  if (TEXT_EXTS.has(ext)) return 'text';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return 'none';
}

function sanitizeObjectKey(rawKey: string): string {
  const clean = rawKey.replace(/^\/+/, '').trim();
  if (!clean || clean.includes('\0')) {
    throw new ValidationError('Chave de objeto S3 inválida.');
  }
  const segments = clean.split('/');
  if (segments.some((s) => s === '..' || s === '.')) {
    throw new ValidationError('A chave de objeto não pode conter segmentos "." ou "..".');
  }
  return clean;
}

function sanitizePrefix(rawPrefix?: string): string {
  if (!rawPrefix) return '';
  const clean = rawPrefix.replace(/^\/+/, '').trim();
  if (!clean) return '';
  if (clean.includes('\0') || clean.split('/').some((s) => s === '..')) {
    throw new ValidationError('Prefixo de pasta inválido.');
  }
  return clean.endsWith('/') ? clean : `${clean}/`;
}

function sanitizeUploadFileName(rawName: string): string {
  const base = rawName.replace(/\\/g, '/').split('/').pop()?.trim() ?? '';
  if (!base || base === '.' || base === '..' || base.includes('\0')) {
    throw new ValidationError('Nome de arquivo inválido para upload.');
  }
  return base;
}

function normalizePublicUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new ValidationError('A URL pública deve começar com http:// ou https://.');
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError('URL pública inválida.');
  }
}

function encodePublicObjectUrl(baseUrl: string, key: string): string | null {
  if (!baseUrl) return null;
  const encodedKey = key
    .replace(/^\/+/, '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${baseUrl.replace(/\/+$/, '')}/${encodedKey}`;
}

async function readStreamWithLimit(stream: Readable, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      throw new ValidationError(
        `Arquivo excede o limite máximo de ${Math.round(maxBytes / (1024 * 1024))} MiB para upload via painel.`,
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

export class BucketsService {
  /** Resolvido por GarageServersService para assinar URLs pré-assinadas com endpoint público. */
  publicEndpointFor: (endpointUrl: string) => Promise<string | null> = async () => null;

  constructor(private readonly vault: EncryptedSettingsService) {}

  private async getStoredConnections(): Promise<StoredBucketConnection[]> {
    const list = await this.vault.getSecret<StoredBucketConnection[] | null>(
      VAULT_BUCKETS_KEY,
      null,
    );
    return Array.isArray(list) ? list : [];
  }

  private async saveStoredConnections(list: StoredBucketConnection[]): Promise<void> {
    await this.vault.setSecret(VAULT_BUCKETS_KEY, list);
  }

  private toPublic(conn: StoredBucketConnection): BucketConnectionPublic {
    let resolvedEndpointUrl = conn.endpoint;
    try {
      resolvedEndpointUrl = resolveS3EndpointUrl(conn.endpoint, conn.useSsl, conn.port);
    } catch {
      // mantém valor bruto caso tenha sido editado externamente
    }
    return {
      id: conn.id,
      name: conn.name,
      provider: conn.provider,
      endpoint: conn.endpoint,
      port: conn.port,
      useSsl: conn.useSsl,
      resolvedEndpointUrl,
      publicUrl: conn.publicUrl,
      region: conn.region,
      bucket: conn.bucket,
      accessKeyIdPreview: maskSecretValue(conn.accessKeyId, 4, 4),
      hasSecretKey: Boolean(conn.secretAccessKey),
      forcePathStyle: conn.forcePathStyle,
      allowInsecureTls: conn.allowInsecureTls,
      readOnly: conn.readOnly,
      createdAt: conn.createdAt,
      updatedAt: conn.updatedAt,
    };
  }

  private createClientFromStored(conn: StoredBucketConnection): S3SigV4Client {
    const resolvedEndpoint = resolveS3EndpointUrl(conn.endpoint, conn.useSsl, conn.port);
    return new S3SigV4Client({
      endpoint: resolvedEndpoint,
      region: conn.region || 'garage',
      bucket: conn.bucket,
      accessKeyId: conn.accessKeyId,
      secretAccessKey: conn.secretAccessKey,
      forcePathStyle: conn.forcePathStyle,
      allowInsecureTls: conn.allowInsecureTls,
    });
  }

  private async requireConnection(
    connectionId: string,
  ): Promise<{ conn: StoredBucketConnection; client: S3SigV4Client }> {
    const list = await this.getStoredConnections();
    const conn = list.find((c) => c.id === connectionId);
    if (!conn) {
      throw new NotFoundError('Conexão de bucket não encontrada.');
    }
    return { conn, client: this.createClientFromStored(conn) };
  }

  private assertWritable(conn: StoredBucketConnection): void {
    if (conn.readOnly) {
      throw new ForbiddenError(
        `A conexão "${conn.name}" está em modo Somente Leitura. Desative o modo Somente Leitura nas configurações da conexão para modificar objetos.`,
      );
    }
  }

  async listConnections(): Promise<BucketConnectionPublic[]> {
    const list = await this.getStoredConnections();
    return list
      .map((c) => this.toPublic(c))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async connectionsByAccessKey(): Promise<Map<string, BucketConnectionRef[]>> {
    const result = new Map<string, BucketConnectionRef[]>();
    for (const conn of await this.getStoredConnections()) {
      const { id, name, bucket, resolvedEndpointUrl: endpointUrl } = this.toPublic(conn);
      const ref = { id, name, bucket, endpointUrl };
      result.set(conn.accessKeyId, [...(result.get(conn.accessKeyId) ?? []), ref]);
    }
    return result;
  }

  /** Só troca uma URL pública listada em `from`, para não apagar a que o usuário definiu. */
  async replacePublicUrl(connectionIds: string[], from: string[], to: string): Promise<void> {
    const list = await this.getStoredConnections();
    const matches = (c: StoredBucketConnection) =>
      connectionIds.includes(c.id) && from.includes(c.publicUrl);
    if (!list.some(matches)) return;
    const publicUrl = normalizePublicUrl(to);
    const updatedAt = new Date().toISOString();
    await this.saveStoredConnections(
      list.map((c) => (matches(c) ? { ...c, publicUrl, updatedAt } : c)),
    );
  }

  async upsertConnection(input: BucketConnectionInput): Promise<BucketConnectionPublic> {
    const list = await this.getStoredConnections();
    const existing = input.id ? list.find((c) => c.id === input.id) : undefined;
    if (input.id && !existing) {
      throw new NotFoundError('Conexão de bucket não encontrada para edição.');
    }

    const accessKeyId = input.accessKeyId?.trim() || existing?.accessKeyId || '';
    const secretAccessKey = input.secretAccessKey?.trim() || existing?.secretAccessKey || '';
    if (!accessKeyId || !secretAccessKey) {
      throw new ValidationError('Informe Access Key ID e Secret Access Key.');
    }

    const port = input.port ?? null;
    // Valida endpoint + porta + protocolo + SSRF
    resolveS3EndpointUrl(input.endpoint, input.useSsl, port);
    const publicUrl = normalizePublicUrl(input.publicUrl ?? '');

    const now = new Date().toISOString();
    const record: StoredBucketConnection = {
      id: existing?.id ?? `bkt_${crypto.randomBytes(6).toString('hex')}`,
      name: input.name.trim(),
      provider: input.provider,
      endpoint: input.endpoint.trim(),
      port,
      useSsl: input.useSsl,
      publicUrl,
      region: input.region.trim() || (input.provider === 'garage' ? 'garage' : 'auto'),
      bucket: input.bucket.trim(),
      accessKeyId,
      secretAccessKey,
      forcePathStyle: input.forcePathStyle,
      allowInsecureTls: input.allowInsecureTls,
      readOnly: input.readOnly,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    const next = existing
      ? list.map((c) => (c.id === existing.id ? record : c))
      : [...list, record];
    await this.saveStoredConnections(next);
    return this.toPublic(record);
  }

  async deleteConnection(connectionId: string): Promise<void> {
    const list = await this.getStoredConnections();
    const filtered = list.filter((c) => c.id !== connectionId);
    if (filtered.length === list.length) {
      throw new NotFoundError('Conexão de bucket não encontrada.');
    }
    await this.saveStoredConnections(filtered);
  }

  async testConnection(input: BucketTestConnectionInput): Promise<BucketTestConnectionResult> {
    const list = await this.getStoredConnections();
    const existing = input.connectionId
      ? list.find((c) => c.id === input.connectionId)
      : undefined;

    const accessKeyId = input.accessKeyId?.trim() || existing?.accessKeyId || '';
    const secretAccessKey = input.secretAccessKey?.trim() || existing?.secretAccessKey || '';
    if (!accessKeyId || !secretAccessKey) {
      throw new ValidationError('Informe Access Key ID e Secret Access Key para testar.');
    }

    const port = input.port ?? null;
    const resolvedEndpointUrl = resolveS3EndpointUrl(input.endpoint, input.useSsl, port);
    const bucket = input.bucket?.trim() || existing?.bucket || '';
    const client = new S3SigV4Client({
      endpoint: resolvedEndpointUrl,
      region: input.region.trim() || (input.provider === 'garage' ? 'garage' : 'auto'),
      bucket: bucket || 'default',
      accessKeyId,
      secretAccessKey,
      forcePathStyle: input.forcePathStyle,
      allowInsecureTls: input.allowInsecureTls,
    });

    const started = Date.now();
    let discoveredBuckets: string[] = [];
    try {
      discoveredBuckets = await client.listBuckets();
    } catch {
      // Chaves com escopo restrito a um único bucket (comum no Garage) não listam buckets
      discoveredBuckets = [];
    }

    if (bucket) {
      try {
        await client.headBucket();
      } catch {
        // Fallback para chaves que permitem ListObjectsV2 mas negam HEAD no bucket
        await client.listObjectsPage({ maxKeys: 1 });
      }
      const latencyMs = Date.now() - started;
      return {
        ok: true,
        resolvedEndpointUrl,
        latencyMs,
        discoveredBuckets,
        message: `Conexão validada com o bucket "${bucket}" (${latencyMs} ms).`,
      };
    }

    if (discoveredBuckets.length > 0) {
      const latencyMs = Date.now() - started;
      return {
        ok: true,
        resolvedEndpointUrl,
        latencyMs,
        discoveredBuckets,
        message: `Autenticado! ${discoveredBuckets.length} bucket(s) descoberto(s) (${latencyMs} ms).`,
      };
    }

    throw new ValidationError(
      'Informe o nome do bucket para validar a conexão (a chave não retornou lista de buckets).',
    );
  }

  async listObjects(
    connectionId: string,
    opts?: { prefix?: string; continuationToken?: string; maxKeys?: number },
  ): Promise<BucketListObjectsResponse> {
    const { conn, client } = await this.requireConnection(connectionId);
    const prefix = sanitizePrefix(opts?.prefix);
    const page = await client.listObjectsPage({
      prefix: prefix || undefined,
      delimiter: '/',
      continuationToken: opts?.continuationToken || undefined,
      maxKeys: Math.min(1000, Math.max(10, opts?.maxKeys ?? 500)),
    });

    const folders: BucketFolderItem[] = page.folders
      .filter((fp) => fp !== prefix)
      .map((fp) => {
        const relative = prefix && fp.startsWith(prefix) ? fp.slice(prefix.length) : fp;
        const name = relative.replace(/\/+$/, '');
        return { prefix: fp, name: name || fp };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const objects: BucketObjectItem[] = page.objects
      .filter((o) => {
        // Oculta o marcador 0-byte da própria pasta atual
        if (o.key === prefix && o.sizeBytes === 0) return false;
        if (o.key.endsWith('/') && o.sizeBytes === 0) return false;
        return true;
      })
      .map((o) => {
        const name = prefix && o.key.startsWith(prefix) ? o.key.slice(prefix.length) : o.key;
        const ext = getExtension(name);
        return {
          key: o.key,
          name,
          sizeBytes: o.sizeBytes,
          lastModified: o.lastModified,
          etag: o.etag ?? null,
          extension: ext,
          previewKind: classifyPreviewKind(ext),
        };
      });

    const totalBytesInPage = objects.reduce((acc, item) => acc + item.sizeBytes, 0);

    return {
      connectionId: conn.id,
      bucket: conn.bucket,
      prefix,
      folders,
      objects,
      isTruncated: page.isTruncated,
      nextContinuationToken: page.nextContinuationToken,
      totalObjectsInPage: objects.length,
      totalBytesInPage,
    };
  }

  async headObject(connectionId: string, rawKey: string): Promise<BucketObjectMetadata> {
    const { conn, client } = await this.requireConnection(connectionId);
    const key = sanitizeObjectKey(rawKey);
    const info = await client.headObject(key);
    return {
      key,
      sizeBytes: info.sizeBytes,
      contentType: info.contentType,
      etag: info.etag,
      lastModified: info.lastModified,
      publicUrl: encodePublicObjectUrl(conn.publicUrl, key),
      customMetadata: info.customMetadata,
    };
  }

  async downloadObject(
    connectionId: string,
    rawKey: string,
  ): Promise<{ buffer: Buffer; fileName: string; contentType: string; sizeBytes: number }> {
    const { client } = await this.requireConnection(connectionId);
    const key = sanitizeObjectKey(rawKey);
    const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024; // 256 MiB (protege contra OOM no limite de 1G da API)
    const head = await client.headObject(key).catch(() => null);
    if (head && head.sizeBytes > MAX_DOWNLOAD_BYTES) {
      throw new ValidationError(
        `Objeto muito grande (${Math.round(head.sizeBytes / (1024 * 1024))} MiB) para download via proxy da API (limite seguro: 256 MiB).`,
      );
    }
    const { buffer, contentType, sizeBytes } = await client.getObjectWithMeta(key);
    const fileName = key.split('/').pop() || 'objeto';
    return { buffer, fileName, contentType, sizeBytes };
  }

  async previewObject(
    connectionId: string,
    rawKey: string,
    opts?: { sudoActive?: boolean },
  ): Promise<{
    buffer: Buffer;
    fileName: string;
    contentType: string;
    sizeBytes: number;
    isSvg: boolean;
  }> {
    const { client } = await this.requireConnection(connectionId);
    const key = sanitizeObjectKey(rawKey);
    const fileName = key.split('/').pop() || 'objeto';
    const ext = getExtension(fileName);
    const previewKind = classifyPreviewKind(ext);
    if (previewKind === 'none') {
      throw new ValidationError(
        'Tipo de arquivo não suportado para pré-visualização inline. Use o botão Baixar (PIN).',
      );
    }
    if ((ext && SENSITIVE_PREVIEW_EXTS.has(ext)) && !opts?.sudoActive) {
      throw new SudoRequiredError(
        'Pré-visualização de arquivos de configuração/dados sensíveis requer Modo Elevado (PIN).',
      );
    }

    // Checa tamanho antes de baixar todo o objeto para preview inline
    try {
      const head = await client.headObject(key);
      if (head.sizeBytes > MAX_PREVIEW_BYTES) {
        throw new ValidationError(
          `Arquivo muito grande para pré-visualização (${Math.round(head.sizeBytes / (1024 * 1024))} MiB). Use o botão Baixar.`,
        );
      }
    } catch (err) {
      if (err instanceof ValidationError) throw err;
    }

    const { buffer, contentType: rawCt, sizeBytes } = await client.getObjectWithMeta(key);
    if (sizeBytes > MAX_PREVIEW_BYTES) {
      throw new ValidationError(
        `Arquivo excede o limite de ${Math.round(MAX_PREVIEW_BYTES / (1024 * 1024))} MiB para pré-visualização. Use o botão Baixar.`,
      );
    }

    const isSvg = ext === 'svg' || rawCt.toLowerCase().includes('image/svg');
    // Força text/plain para HTML no preview para impedir execução XSS
    const safeContentType =
      ext === 'html' || rawCt.toLowerCase().includes('text/html')
        ? 'text/plain; charset=utf-8'
        : rawCt && rawCt !== 'application/octet-stream' && rawCt !== 'binary/octet-stream'
          ? rawCt
          : (ext && MIME_BY_EXT[ext]) || 'application/octet-stream';

    return {
      buffer,
      fileName,
      contentType: safeContentType,
      sizeBytes,
      isSvg,
    };
  }

  async uploadObject(
    connectionId: string,
    rawPrefix: string | undefined,
    rawFileName: string,
    stream: Readable,
    providedMime?: string,
  ): Promise<{ key: string; sizeBytes: number; contentType: string }> {
    const { conn, client } = await this.requireConnection(connectionId);
    this.assertWritable(conn);

    const prefix = sanitizePrefix(rawPrefix);
    const fileName = sanitizeUploadFileName(rawFileName);
    const fullKey = `${prefix}${fileName}`;
    const buffer = await readStreamWithLimit(stream, MAX_UPLOAD_BYTES);

    const ext = getExtension(fileName);
    const contentType =
      providedMime && providedMime !== 'application/octet-stream'
        ? providedMime
        : (ext && MIME_BY_EXT[ext]) || 'application/octet-stream';

    await client.putObject(fullKey, buffer, contentType);
    return { key: fullKey, sizeBytes: buffer.length, contentType };
  }

  async createFolder(connectionId: string, rawPrefix: string): Promise<{ prefix: string }> {
    const { conn, client } = await this.requireConnection(connectionId);
    this.assertWritable(conn);

    const prefix = sanitizePrefix(rawPrefix);
    if (!prefix) {
      throw new ValidationError('Informe o nome da pasta.');
    }
    await client.putObject(prefix, Buffer.alloc(0), 'application/x-directory');
    return { prefix };
  }

  async renameObject(
    connectionId: string,
    rawFromKey: string,
    rawToKey: string,
  ): Promise<{ fromKey: string; toKey: string }> {
    const { conn, client } = await this.requireConnection(connectionId);
    this.assertWritable(conn);

    const fromKey = sanitizeObjectKey(rawFromKey);
    const toKey = sanitizeObjectKey(rawToKey);
    if (fromKey === toKey) {
      throw new ValidationError('A chave de destino deve ser diferente da origem.');
    }
    await client.copyObject(fromKey, toKey);
    await client.deleteObject(fromKey);
    return { fromKey, toKey };
  }

  async deleteObject(connectionId: string, rawKey: string): Promise<void> {
    const { conn, client } = await this.requireConnection(connectionId);
    this.assertWritable(conn);
    const key = sanitizeObjectKey(rawKey);
    await client.deleteObject(key);
  }

  async deleteObjectsBatch(
    connectionId: string,
    keys: string[],
  ): Promise<{ deleted: number; errors: Array<{ key: string; message: string }> }> {
    const { conn, client } = await this.requireConnection(connectionId);
    this.assertWritable(conn);

    let deleted = 0;
    const errors: Array<{ key: string; message: string }> = [];
    for (const rawKey of keys) {
      try {
        const key = sanitizeObjectKey(rawKey);
        await client.deleteObject(key);
        deleted += 1;
      } catch (err) {
        errors.push({
          key: rawKey,
          message: err instanceof Error ? err.message : 'Falha ao excluir objeto.',
        });
      }
    }
    return { deleted, errors };
  }

  async presignObject(
    connectionId: string,
    rawKey: string,
    expiresInSeconds = 900,
  ): Promise<BucketPresignResponse> {
    const { conn, client } = await this.requireConnection(connectionId);
    const key = sanitizeObjectKey(rawKey);
    const publicEndpoint = await this.publicEndpointFor(
      resolveS3EndpointUrl(conn.endpoint, conn.useSsl, conn.port),
    ).catch(() => null);
    const signer = publicEndpoint
      ? this.createClientFromStored({
          ...conn,
          endpoint: publicEndpoint,
          useSsl: publicEndpoint.startsWith('https:'),
          port: null,
          forcePathStyle: true,
        })
      : client;
    return signer.buildPresignedGetUrl(key, expiresInSeconds);
  }
}
