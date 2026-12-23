import crypto from 'node:crypto';
import net from 'node:net';
import {
  GARAGE_LOCAL_SERVER_ID,
  type GarageServer,
  type GarageServerInput,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeResolvedUrl, isBlockedIpAddress } from '../../domain/policies/url-policy.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import type { BucketsService } from './buckets.service.js';
import {
  GarageAdminService,
  type GarageAccess,
  type GarageAccessResolver,
  type GaragePublisher,
} from './garage-admin.service.js';

type StoredServer = GarageAccess & { id: string };

const VAULT_KEY = 'garage:servers';

function assertTokenIsProtected(adminUrl: string): void {
  const { protocol, hostname } = new URL(adminUrl);
  if (protocol === 'https:') return;
  const host = hostname.replace(/^\[|\]$/g, '');
  const isPrivate = net.isIP(host)
    ? isBlockedIpAddress(host, true)
    : !host.includes('.') || /\.(?:local|lan|svc)$/.test(host);
  if (!isPrivate) {
    throw new ValidationError(
      'Use https:// na API de administração. Com http:// o token passaria sem criptografia pela internet.',
    );
  }
}

function toPublic(id: string, access: GarageAccess): GarageServer {
  return {
    id,
    name: access.name,
    local: id === GARAGE_LOCAL_SERVER_ID,
    adminUrl: access.adminUrl,
    s3Url: access.s3Url,
    s3PublicUrl: access.s3PublicUrl,
    webUrl: access.webUrl,
    region: access.region,
  };
}

export class GarageServersService {
  private readonly services = new Map<string, GarageAdminService>();

  constructor(
    private readonly vault: EncryptedSettingsService,
    private readonly resolveLocal: GarageAccessResolver,
    private readonly buckets: BucketsService,
    private readonly publisher: GaragePublisher,
  ) {}

  private async stored(): Promise<StoredServer[]> {
    const list = await this.vault.getSecret<StoredServer[] | null>(VAULT_KEY, null);
    return Array.isArray(list) ? list : [];
  }

  async list(): Promise<GarageServer[]> {
    const [local, stored] = await Promise.all([
      this.resolveLocal().catch(() => null),
      this.stored(),
    ]);
    return [
      ...(local ? [toPublic(GARAGE_LOCAL_SERVER_ID, local)] : []),
      ...stored.map((s) => toPublic(s.id, s)),
    ];
  }

  async get(id: string): Promise<GarageAdminService> {
    const existing = this.services.get(id);
    if (existing) return existing;
    if (id !== GARAGE_LOCAL_SERVER_ID) await this.requireStored(id);
    const service = new GarageAdminService(
      id === GARAGE_LOCAL_SERVER_ID ? this.resolveLocal : () => this.requireStored(id),
      this.buckets,
      this.publisher,
    );
    this.services.set(id, service);
    return service;
  }

  private async requireStored(id: string): Promise<StoredServer> {
    const server = (await this.stored()).find((s) => s.id === id);
    if (!server) throw new NotFoundError('Servidor Garage não encontrado.');
    return server;
  }

  async save(input: GarageServerInput, id?: string): Promise<GarageServer> {
    const current = id ? await this.requireStored(id) : undefined;
    const origin = (url: string) => (url ? new URL(url).origin : '');
    const adminUrl = origin(input.adminUrl);
    const token = input.adminToken || (current?.adminUrl === adminUrl ? current.token : '');
    if (!token) throw new ValidationError('Informe o token de administração deste servidor.');

    const server: StoredServer = {
      id: current?.id ?? `grg_${crypto.randomBytes(6).toString('hex')}`,
      name: input.name,
      token,
      adminUrl,
      s3Url: origin(input.s3Url),
      s3PublicUrl: origin(input.s3PublicUrl),
      webUrl: origin(input.webUrl),
      region: input.region,
    };
    assertTokenIsProtected(server.adminUrl);
    for (const url of [server.s3Url, server.s3PublicUrl, server.webUrl]) {
      if (url) await assertSafeResolvedUrl(url);
    }
    await new GarageAdminService(async () => server, this.buckets, this.publisher).overview();

    const list = await this.stored();
    await this.vault.setSecret(
      VAULT_KEY,
      current ? list.map((s) => (s.id === server.id ? server : s)) : [...list, server],
    );
    this.services.delete(server.id);
    return toPublic(server.id, server);
  }

  async remove(id: string): Promise<string> {
    const server = await this.requireStored(id);
    await this.vault.setSecret(
      VAULT_KEY,
      (await this.stored()).filter((s) => s.id !== id),
    );
    this.services.delete(id);
    return server.name;
  }

  async publicS3For(endpointUrl: string): Promise<string | null> {
    const { origin } = new URL(endpointUrl);
    return (await this.list()).find((s) => s.s3Url === origin)?.s3PublicUrl || null;
  }
}
