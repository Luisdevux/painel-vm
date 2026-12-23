import type {
  BucketConnectionPublic,
  GarageBucket,
  GarageKeySecret,
  GarageKeyUpdate,
  GarageOverview,
  GaragePermissions,
  GaragePermissionsBody,
  GaragePublishResult,
  GarageQuotasBody,
} from '@vmcontrol/shared';
import { AppError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeResolvedUrl } from '../../domain/policies/url-policy.js';
import {
  normalizeK8sError,
  type K8sClientProvider,
} from '../../infrastructure/k8s/k8s-client.js';
import type { CloudflareApiService } from '../monitoring/cloudflare-api.service.js';
import type { BucketConnectionRef, BucketsService } from './buckets.service.js';

const REQUEST_TIMEOUT_MS = 10_000;
const ACCESS_CACHE_MS = 60_000;
const S3_PORT = 3900;
const WEB_PORT = 3902;
const ADMIN_PORT = 3903;

export interface GarageAccess {
  name: string;
  token: string;
  adminUrl: string;
  s3Url: string;
  s3PublicUrl: string;
  webUrl: string;
  region: string;
}

export type GarageAccessResolver = () => Promise<GarageAccess>;

export type GaragePublisher = Pick<
  CloudflareApiService,
  'getPublicConfig' | 'getTunnelRoutes' | 'listDnsRecords' | 'publishAppRoute' | 'unpublishAppRoute'
>;

type ApiVersion = 1 | 2;

interface GarageSession {
  access: GarageAccess;
  version: ApiVersion;
}

interface RawResponse {
  status: number;
  body: unknown;
}

const OPERATIONS = {
  status: { 1: ['GET', '/v1/status'], 2: ['GET', '/v2/GetClusterStatus'] },
  health: { 1: ['GET', '/v1/health'], 2: ['GET', '/v2/GetClusterHealth'] },
  listBuckets: { 1: ['GET', '/v1/bucket?list'], 2: ['GET', '/v2/ListBuckets'] },
  getBucket: { 1: ['GET', '/v1/bucket'], 2: ['GET', '/v2/GetBucketInfo'] },
  createBucket: { 1: ['POST', '/v1/bucket'], 2: ['POST', '/v2/CreateBucket'] },
  updateBucket: { 1: ['PUT', '/v1/bucket'], 2: ['POST', '/v2/UpdateBucket'] },
  deleteBucket: { 1: ['DELETE', '/v1/bucket'], 2: ['POST', '/v2/DeleteBucket'] },
  allowKey: { 1: ['POST', '/v1/bucket/allow'], 2: ['POST', '/v2/AllowBucketKey'] },
  denyKey: { 1: ['POST', '/v1/bucket/deny'], 2: ['POST', '/v2/DenyBucketKey'] },
  listKeys: { 1: ['GET', '/v1/key?list'], 2: ['GET', '/v2/ListKeys'] },
  getKey: { 1: ['GET', '/v1/key'], 2: ['GET', '/v2/GetKeyInfo'] },
  createKey: { 1: ['POST', '/v1/key'], 2: ['POST', '/v2/CreateKey'] },
  updateKey: { 1: ['POST', '/v1/key'], 2: ['POST', '/v2/UpdateKey'] },
  deleteKey: { 1: ['DELETE', '/v1/key'], 2: ['POST', '/v2/DeleteKey'] },
} as const;

interface RawStatus {
  garageVersion?: string;
  layout?: { roles?: Array<{ capacity: number | null }> };
  nodes?: Array<{ garageVersion?: string | null; role?: { capacity?: number | null } | null }>;
}

interface RawHealth {
  status: string;
  knownNodes: number;
  connectedNodes: number;
}

interface RawBucket {
  id: string;
  globalAliases: string[];
  websiteAccess: boolean;
  keys: Array<{ accessKeyId: string; name: string; permissions: GaragePermissions }>;
  objects: number;
  bytes: number;
  unfinishedUploads: number;
  quotas: { maxSize: number | null; maxObjects: number | null };
}

interface RawKey {
  name: string;
  accessKeyId: string;
  secretAccessKey?: string | null;
  permissions: { createBucket: boolean };
  buckets?: unknown[];
}

interface BucketContext {
  zone: string | null;
  connections: Map<string, BucketConnectionRef[]>;
}

/** Lê endereço e token do próprio cluster; o token nunca sai do processo da API. */
export function createK8sGarageAccessResolver(
  k8s: K8sClientProvider,
  cfg: { namespace: string; service: string; secret: string; s3PublicUrl: string },
): GarageAccessResolver {
  return async () => {
    const { core } = k8s.requireClients();
    try {
      const [svc, secret] = await Promise.all([
        core.readNamespacedService({ namespace: cfg.namespace, name: cfg.service }),
        core.readNamespacedSecret({ namespace: cfg.namespace, name: cfg.secret }),
      ]);
      const host = svc.spec?.clusterIP;
      const token = Buffer.from(secret.data?.GARAGE_ADMIN_TOKEN ?? '', 'base64')
        .toString('utf8')
        .trim();
      if (!host || host === 'None' || !token) {
        throw new NotFoundError('Service ou GARAGE_ADMIN_TOKEN do Garage não encontrado no cluster.');
      }
      return {
        name: 'Garage',
        token,
        adminUrl: `http://${host}:${ADMIN_PORT}`,
        s3Url: `http://${host}:${S3_PORT}`,
        s3PublicUrl: cfg.s3PublicUrl,
        webUrl: `http://${cfg.service}.${cfg.namespace}.svc.cluster.local:${WEB_PORT}`,
        region: 'garage',
      };
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao localizar o Garage no cluster');
    }
  };
}

/** Administra um servidor Garage. Para vários servidores, veja GarageServersService. */
export class GarageAdminService {
  private cached: { session: GarageSession; expiresAt: number } | null = null;

  constructor(
    private readonly resolveAccess: GarageAccessResolver,
    private readonly buckets: BucketsService,
    private readonly publisher: GaragePublisher,
  ) {}

  private async session(): Promise<GarageSession> {
    if (this.cached && this.cached.expiresAt > Date.now()) return this.cached.session;
    const access = await this.resolveAccess();
    const probe = await this.send(access, 'GET', '/v1/status');
    const version: ApiVersion = probe.status === 400 ? 2 : 1;
    if (version === 1) this.unwrap(probe);
    const session = { access, version };
    this.cached = { session, expiresAt: Date.now() + ACCESS_CACHE_MS };
    return session;
  }

  private async send(
    access: GarageAccess,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<RawResponse> {
    const url = `${access.adminUrl}${path}`;
    await assertSafeResolvedUrl(url);
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          Authorization: `Bearer ${access.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      status = res.status;
      text = await res.text();
    } catch {
      this.cached = null;
      throw new AppError(502, 'INTERNAL_ERROR', 'API de administração do Garage não respondeu.');
    }
    try {
      return { status, body: text ? JSON.parse(text) : undefined };
    } catch {
      return { status, body: undefined };
    }
  }

  private unwrap<T>({ status, body }: RawResponse): T {
    if (status >= 200 && status < 300) return body as T;
    const message = (body as { message?: string } | undefined)?.message ?? `HTTP ${status}`;
    if (status === 401 || status === 403) {
      this.cached = null;
      throw new AppError(502, 'INTERNAL_ERROR', 'O Garage recusou o token de administração.');
    }
    if (status === 404) throw new NotFoundError(`Garage: ${message}`);
    if (status === 400 || status === 409) throw new ValidationError(`Garage: ${message}`);
    throw new AppError(502, 'INTERNAL_ERROR', `Garage: ${message}`);
  }

  private async call<T = unknown>(
    operation: keyof typeof OPERATIONS,
    query?: Record<string, string>,
    body?: unknown,
  ): Promise<T> {
    const { access, version } = await this.session();
    const [method, path] = OPERATIONS[operation][version];
    const suffix = query ? `?${new URLSearchParams(query).toString()}` : '';
    return this.unwrap<T>(await this.send(access, method, `${path}${suffix}`, body));
  }

  private async zone(): Promise<string | null> {
    const cfg = await this.publisher.getPublicConfig();
    return cfg.configured && cfg.zoneName ? cfg.zoneName.toLowerCase() : null;
  }

  private async context(): Promise<BucketContext> {
    const [zone, connections] = await Promise.all([
      this.zone(),
      this.buckets.connectionsByAccessKey(),
    ]);
    return { zone, connections };
  }

  private async getBucket(id: string, context?: BucketContext): Promise<GarageBucket> {
    const { zone, connections } = context ?? (await this.context());
    const raw = await this.call<RawBucket>('getBucket', { id });
    const isPublicHost = (alias: string) => zone !== null && alias.endsWith(`.${zone}`);
    const publicHosts = raw.globalAliases.filter(isPublicHost);
    const aliases = [...raw.globalAliases.filter((a) => !isPublicHost(a)), ...publicHosts];
    const keys = raw.keys.filter(({ permissions: p }) => p.read || p.write || p.owner);
    const connection = keys
      .filter((k) => k.permissions.read)
      .flatMap((k) => connections.get(k.accessKeyId) ?? [])
      .find((c) => aliases.includes(c.bucket));
    return {
      id: raw.id,
      name: aliases[0] ?? raw.id.slice(0, 16),
      aliases,
      publicHosts,
      panelConnectionId: connection?.id ?? null,
      objects: raw.objects,
      bytes: raw.bytes,
      unfinishedUploads: raw.unfinishedUploads,
      websiteAccess: raw.websiteAccess,
      maxSizeBytes: raw.quotas.maxSize,
      maxObjects: raw.quotas.maxObjects,
      keys: keys.map((k) => ({
        accessKeyId: k.accessKeyId,
        name: k.name,
        permissions: k.permissions,
      })),
    };
  }

  async overview(): Promise<GarageOverview> {
    const { access } = await this.session();
    const [status, health, bucketList, keyList, context] = await Promise.all([
      this.call<RawStatus>('status'),
      this.call<RawHealth>('health'),
      this.call<Array<{ id: string }>>('listBuckets'),
      this.call<Array<{ id: string }>>('listKeys'),
      this.context(),
    ]);
    const [buckets, keys] = await Promise.all([
      Promise.all(bucketList.map((b) => this.getBucket(b.id, context))),
      Promise.all(keyList.map((k) => this.call<RawKey>('getKey', { id: k.id }))),
    ]);
    const roles = status.layout?.roles ?? (status.nodes ?? []).map((n) => n.role);
    const publishBlockedReason = !context.zone
      ? 'Configure a API da Cloudflare em Domínios & Cloudflare para publicar buckets.'
      : !access.webUrl
        ? 'Informe o endereço web (s3_web) deste servidor para publicar buckets.'
        : null;
    return {
      version:
        status.garageVersion ?? status.nodes?.find((n) => n.garageVersion)?.garageVersion ?? '?',
      status: health.status,
      nodesUp: health.connectedNodes,
      nodesTotal: health.knownNodes,
      capacityBytes: roles.reduce((sum, r) => sum + (r?.capacity ?? 0), 0),
      usedBytes: buckets.reduce((sum, b) => sum + b.bytes, 0),
      s3Endpoint: access.s3Url,
      s3PublicEndpoint: access.s3PublicUrl || null,
      region: access.region,
      publishZone: publishBlockedReason ? null : context.zone,
      publishBlockedReason,
      buckets: buckets.sort((a, b) => a.name.localeCompare(b.name)),
      keys: keys
        .map((k) => ({
          accessKeyId: k.accessKeyId,
          name: k.name,
          canCreateBuckets: k.permissions.createBucket,
          panelConnections: (context.connections.get(k.accessKeyId) ?? []).map((c) => c.name),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async createBucket(name: string): Promise<{ connected: boolean }> {
    await this.assertNotPublicHost(name);
    const { id } = await this.call<{ id: string }>('createBucket', undefined, {
      globalAlias: name,
    });
    return this.connectToPanel(id, false).then(
      () => ({ connected: true }),
      () => ({ connected: false }),
    );
  }

  async deleteBucket(id: string): Promise<string> {
    const bucket = await this.getBucket(id);
    if (bucket.objects > 0) {
      throw new ValidationError(
        `O bucket ainda tem ${bucket.objects} objeto(s). Esvazie-o antes de excluir.`,
      );
    }
    if (bucket.websiteAccess || bucket.publicHosts.length > 0) {
      throw new ValidationError(
        'Torne o bucket privado antes de excluir, para remover o endereço público.',
      );
    }
    const connectionIds = await this.connectionIds(bucket);
    await this.call('deleteBucket', { id });
    for (const connectionId of connectionIds) await this.buckets.deleteConnection(connectionId);
    await this.deletePanelKeys(bucket);
    return bucket.name;
  }

  private async deletePanelKeys(bucket: GarageBucket): Promise<void> {
    const names = bucket.aliases.map((a) => `painel-${a}`);
    const inUse = await this.buckets.connectionsByAccessKey();
    for (const { accessKeyId, name } of bucket.keys) {
      if (!names.includes(name) || inUse.has(accessKeyId)) continue;
      const key = await this.call<RawKey>('getKey', { id: accessKeyId }).catch(() => null);
      if (key?.buckets?.length === 0) await this.deleteKey(accessKeyId).catch(() => undefined);
    }
  }

  async setQuotas(id: string, quotas: GarageQuotasBody): Promise<void> {
    await this.call(
      'updateBucket',
      { id },
      { quotas: { maxSize: quotas.maxSizeBytes, maxObjects: quotas.maxObjects } },
    );
  }

  async addAlias(id: string, alias: string): Promise<void> {
    await this.assertNotPublicHost(alias);
    await this.changeAlias('add', id, alias);
  }

  async removeAlias(id: string, alias: string): Promise<void> {
    const bucket = await this.getBucket(id);
    if (bucket.publicHosts.includes(alias)) {
      throw new ValidationError('Este nome é o endereço público do bucket. Use "Tornar privado".');
    }
    if (bucket.aliases.length - bucket.publicHosts.length <= 1) {
      throw new ValidationError('O bucket precisa manter pelo menos um nome.');
    }
    await this.changeAlias('remove', id, alias);
  }

  private async assertNotPublicHost(alias: string): Promise<void> {
    const zone = await this.zone();
    if (zone && alias.endsWith(`.${zone}`)) {
      throw new ValidationError('Para usar um endereço do seu domínio, use "Tornar público".');
    }
  }

  private async changeAlias(action: 'add' | 'remove', id: string, alias: string): Promise<void> {
    const { access, version } = await this.session();
    const response =
      version === 1
        ? await this.send(
            access,
            action === 'add' ? 'PUT' : 'DELETE',
            `/v1/bucket/alias/global?${new URLSearchParams({ id, alias }).toString()}`,
          )
        : await this.send(
            access,
            'POST',
            action === 'add' ? '/v2/AddBucketAlias' : '/v2/RemoveBucketAlias',
            { bucketId: id, globalAlias: alias },
          );
    this.unwrap(response);
  }

  async setPermissions(bucketId: string, input: GaragePermissionsBody): Promise<void> {
    const { accessKeyId, read, write, owner } = input;
    if (!read || !write || !owner) {
      await this.call('denyKey', undefined, {
        bucketId,
        accessKeyId,
        permissions: { read: !read, write: !write, owner: !owner },
      });
    }
    if (read || write || owner) {
      await this.call('allowKey', undefined, {
        bucketId,
        accessKeyId,
        permissions: { read, write, owner },
      });
    }
  }

  private async setWebsite(id: string, enabled: boolean): Promise<void> {
    await this.call(
      'updateBucket',
      { id },
      { websiteAccess: enabled ? { enabled, indexDocument: 'index.html' } : { enabled } },
    );
  }

  async publish(id: string, subdomain: string): Promise<GaragePublishResult> {
    const [{ access }, zone, bucket] = await Promise.all([
      this.session(),
      this.zone(),
      this.getBucket(id),
    ]);
    if (!zone) throw new ValidationError('Configure a API da Cloudflare antes de publicar.');
    if (!access.webUrl) {
      throw new ValidationError('Informe o endereço web (s3_web) deste servidor antes de publicar.');
    }
    if (bucket.publicHosts.length > 0) {
      throw new ValidationError(`O bucket já usa ${bucket.publicHosts[0]}. Torne-o privado antes.`);
    }
    const host = `${subdomain}.${zone}`;
    if (host.length > 63) {
      throw new ValidationError('Endereço longo demais (máximo de 63 caracteres).');
    }
    await this.assertHostFree(host);

    await this.changeAlias('add', id, host);
    try {
      await this.setWebsite(id, true);
      await this.publisher.publishAppRoute({
        hostname: host,
        service: access.webUrl,
        createDnsCname: true,
      });
    } catch (err) {
      if (!bucket.websiteAccess) await this.setWebsite(id, false).catch(() => undefined);
      const cleaned = await this.removeRoute(host, access.webUrl).then(
        () => true,
        () => false,
      );
      if (cleaned) await this.changeAlias('remove', id, host).catch(() => undefined);
      throw err;
    }

    const url = `https://${host}`;
    await this.buckets.replacePublicUrl(await this.connectionIds(bucket), [''], url);
    return { url };
  }

  async unpublish(id: string): Promise<string> {
    const [{ access }, bucket] = await Promise.all([this.session(), this.getBucket(id)]);
    await this.setWebsite(id, false);
    for (const host of bucket.publicHosts) {
      await this.removeRoute(host, access.webUrl);
      await this.changeAlias('remove', id, host);
    }
    await this.buckets.replacePublicUrl(
      await this.connectionIds(bucket),
      bucket.publicHosts.map((h) => `https://${h}`),
      '',
    );
    return bucket.name;
  }

  private async assertHostFree(host: string): Promise<void> {
    const [cfg, { routes }, { records }] = await Promise.all([
      this.publisher.getPublicConfig(),
      this.publisher.getTunnelRoutes(),
      this.publisher.listDnsRecords(),
    ]);
    const tunnel = `${cfg.tunnelId}.cfargotunnel.com`.toLowerCase();
    const taken =
      routes.some((r) => r.hostname.toLowerCase() === host) ||
      records.some(
        (r) =>
          r.name.toLowerCase() === host &&
          ['A', 'AAAA', 'CNAME'].includes(r.type) &&
          r.content.toLowerCase() !== tunnel,
      );
    if (taken) throw new ValidationError(`${host} já está em uso na Cloudflare. Escolha outro.`);
  }

  private async removeRoute(host: string, webUrl: string): Promise<void> {
    const { routes } = await this.publisher.getTunnelRoutes();
    const current = routes.filter((r) => r.hostname.toLowerCase() === host);
    if (current.some((r) => r.service !== webUrl)) return;
    await this.publisher.unpublishAppRoute(host);
  }

  private async connectionIds(bucket: GarageBucket): Promise<string[]> {
    const connections = await this.buckets.connectionsByAccessKey();
    return bucket.keys
      .flatMap((k) => connections.get(k.accessKeyId) ?? [])
      .filter((c) => bucket.aliases.includes(c.bucket))
      .map((c) => c.id);
  }

  async revealSecret(id: string): Promise<GarageKeySecret> {
    const key = await this.call<RawKey>('getKey', { id, showSecretKey: 'true' });
    if (!key.secretAccessKey) {
      throw new AppError(502, 'INTERNAL_ERROR', 'O Garage não devolveu o secret desta key.');
    }
    return { accessKeyId: key.accessKeyId, name: key.name, secretAccessKey: key.secretAccessKey };
  }

  async createKey(name: string, canCreateBuckets: boolean): Promise<GarageKeySecret> {
    const created = await this.call<RawKey>('createKey', undefined, { name });
    try {
      if (canCreateBuckets) await this.updateKey(created.accessKeyId, { name, canCreateBuckets });
      return await this.revealSecret(created.accessKeyId);
    } catch (err) {
      await this.deleteKey(created.accessKeyId).catch(() => undefined);
      throw err;
    }
  }

  async updateKey(id: string, input: GarageKeyUpdate): Promise<void> {
    await this.call(
      'updateKey',
      { id },
      { name: input.name, [input.canCreateBuckets ? 'allow' : 'deny']: { createBucket: true } },
    );
  }

  async deleteKey(id: string): Promise<void> {
    await this.call('deleteKey', { id });
  }

  async connectToPanel(bucketId: string, readOnly: boolean): Promise<BucketConnectionPublic> {
    const [{ access }, bucket] = await Promise.all([this.session(), this.getBucket(bucketId)]);
    const alias = bucket.aliases[0];
    if (!alias) throw new ValidationError('O bucket precisa de um nome para ser conectado.');
    const s3 = new URL(access.s3Url);

    const key = await this.createKey(`painel-${alias}`, false);
    try {
      await this.setPermissions(bucketId, {
        accessKeyId: key.accessKeyId,
        read: true,
        write: !readOnly,
        owner: false,
      });
      return await this.buckets.upsertConnection({
        name: `${access.name} ${alias}`.slice(0, 60),
        provider: 'garage',
        endpoint: s3.hostname,
        port: s3.port ? Number(s3.port) : null,
        useSsl: s3.protocol === 'https:',
        publicUrl:
          bucket.websiteAccess && bucket.publicHosts[0] ? `https://${bucket.publicHosts[0]}` : '',
        region: access.region,
        bucket: alias,
        accessKeyId: key.accessKeyId,
        secretAccessKey: key.secretAccessKey,
        forcePathStyle: true,
        allowInsecureTls: false,
        readOnly,
      });
    } catch (err) {
      await this.deleteKey(key.accessKeyId).catch(() => undefined);
      throw err;
    }
  }
}
