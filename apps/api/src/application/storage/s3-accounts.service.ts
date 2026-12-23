import crypto from 'node:crypto';
import type {
  BucketConnectionPublic,
  S3Account,
  S3AccountBucket,
  S3AccountInput,
  S3AccountProvider,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { maskSecretValue } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import {
  S3SigV4Client,
  resolveS3EndpointUrl,
} from '../../infrastructure/storage/s3-sigv4.client.js';
import type { BucketsService } from './buckets.service.js';

interface StoredAccount {
  id: string;
  name: string;
  provider: S3AccountProvider;
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const VAULT_KEY = 's3:accounts';

function toPublic(account: StoredAccount): S3Account {
  return {
    id: account.id,
    name: account.name,
    provider: account.provider,
    endpoint: account.endpoint,
    region: account.region,
    accessKeyIdPreview: maskSecretValue(account.accessKeyId, 4, 4),
  };
}

export class S3AccountsService {
  constructor(
    private readonly vault: EncryptedSettingsService,
    private readonly buckets: BucketsService,
  ) {}

  private async stored(): Promise<StoredAccount[]> {
    const list = await this.vault.getSecret<StoredAccount[] | null>(VAULT_KEY, null);
    return Array.isArray(list) ? list : [];
  }

  private async require(id: string): Promise<StoredAccount> {
    const account = (await this.stored()).find((a) => a.id === id);
    if (!account) throw new NotFoundError('Conta S3 não encontrada.');
    return account;
  }

  private client(account: StoredAccount, bucket = ''): S3SigV4Client {
    return new S3SigV4Client({
      endpoint: account.endpoint,
      region: account.region,
      bucket,
      accessKeyId: account.accessKeyId,
      secretAccessKey: account.secretAccessKey,
      forcePathStyle: true,
    });
  }

  async list(): Promise<S3Account[]> {
    return (await this.stored()).map(toPublic);
  }

  async save(input: S3AccountInput, id?: string): Promise<S3Account> {
    const current = id ? await this.require(id) : undefined;
    if (Boolean(input.accessKeyId) !== Boolean(input.secretAccessKey)) {
      throw new ValidationError('Informe Access Key ID e Secret Access Key juntos.');
    }
    const accessKeyId = input.accessKeyId || current?.accessKeyId;
    const secretAccessKey = input.secretAccessKey || current?.secretAccessKey;
    if (!accessKeyId || !secretAccessKey) {
      throw new ValidationError('Informe Access Key ID e Secret Access Key.');
    }
    const account: StoredAccount = {
      id: current?.id ?? `s3a_${crypto.randomBytes(6).toString('hex')}`,
      name: input.name,
      provider: input.provider,
      endpoint: resolveS3EndpointUrl(input.endpoint, /^https:/i.test(input.endpoint)),
      region: input.region,
      accessKeyId,
      secretAccessKey,
    };
    await this.client(account).listBuckets();

    const list = await this.stored();
    await this.vault.setSecret(
      VAULT_KEY,
      current ? list.map((a) => (a.id === account.id ? account : a)) : [...list, account],
    );
    return toPublic(account);
  }

  async remove(id: string): Promise<string> {
    const { name } = await this.require(id);
    await this.vault.setSecret(
      VAULT_KEY,
      (await this.stored()).filter((a) => a.id !== id),
    );
    return name;
  }

  async listBuckets(id: string): Promise<S3AccountBucket[]> {
    const account = await this.require(id);
    const [names, connections] = await Promise.all([
      this.client(account).listBuckets(),
      this.buckets.connectionsByAccessKey(),
    ]);
    const own = (connections.get(account.accessKeyId) ?? []).filter(
      (c) => c.endpointUrl === account.endpoint,
    );
    return names.map((name) => ({
      name,
      panelConnectionId: own.find((c) => c.bucket === name)?.id ?? null,
    }));
  }

  async createBucket(id: string, bucket: string): Promise<{ connected: boolean }> {
    const account = await this.require(id);
    const location =
      account.provider === 's3' && account.region !== 'us-east-1' ? account.region : undefined;
    await this.client(account, bucket).createBucket(location);
    return this.connect(account, bucket).then(
      () => ({ connected: true }),
      () => ({ connected: false }),
    );
  }

  async deleteBucket(id: string, bucket: string): Promise<void> {
    const client = this.client(await this.require(id), bucket);
    const page = await client.listObjectsPage({ maxKeys: 1 });
    if (page.objects.length > 0 || page.folders.length > 0) {
      throw new ValidationError('O bucket ainda tem objetos. Esvazie-o antes de excluir.');
    }
    const connectionId = (await this.listBuckets(id)).find((b) => b.name === bucket)
      ?.panelConnectionId;
    await client.deleteBucket();
    if (connectionId) await this.buckets.deleteConnection(connectionId);
  }

  async openBucket(id: string, bucket: string): Promise<{ connectionId: string }> {
    const account = await this.require(id);
    const existing = (await this.listBuckets(id)).find((b) => b.name === bucket);
    if (!existing) throw new NotFoundError('Bucket não encontrado nesta conta.');
    if (existing.panelConnectionId) return { connectionId: existing.panelConnectionId };

    await this.client(account, bucket).listObjectsPage({ maxKeys: 1 });
    return { connectionId: (await this.connect(account, bucket)).id };
  }

  private connect(account: StoredAccount, bucket: string): Promise<BucketConnectionPublic> {
    return this.buckets.upsertConnection({
      name: `${account.name} ${bucket}`.slice(0, 80),
      provider: account.provider,
      endpoint: account.endpoint,
      port: null,
      useSsl: account.endpoint.startsWith('https:'),
      publicUrl: '',
      region: account.region,
      bucket,
      accessKeyId: account.accessKeyId,
      secretAccessKey: account.secretAccessKey,
      forcePathStyle: account.provider !== 's3' || bucket.includes('.'),
      allowInsecureTls: false,
      readOnly: false,
    });
  }
}
