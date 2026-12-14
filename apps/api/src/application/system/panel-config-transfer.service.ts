import crypto from 'node:crypto';
import os from 'node:os';
import type {
  ConfigBundleSection,
  ConfigBundleSummary,
  EncryptedConfigBundle,
  ExportConfigBundleBody,
  ExportConfigBundleResponse,
  ImportConfigApplyBody,
  ImportConfigApplyResult,
  ImportConfigPreviewBody,
  PanelPreferences,
  SnippetCategory,
  StatusPageConfig,
} from '@vmcontrol/shared';
import { ValidationError } from '../../domain/errors/app-error.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import type { DeployWebhooksService } from '../host/deploy-webhooks.service.js';
import type { AlertsService } from '../monitoring/alerts.service.js';
import type { HealthCheckService } from '../monitoring/health-check.service.js';
import type { SnippetsService } from '../snippets/snippets.service.js';
import type { PanelPreferencesService } from './panel-preferences.service.js';

interface DecryptedBundlePayload {
  format: 'vmcontrol-config-bundle-v1';
  createdAt: string;
  sourceHost: string;
  includeSecrets: boolean;
  preferences?: PanelPreferences;
  statusPage?: StatusPageConfig;
  healthChecks?: Array<{ name: string; url: string; enabled: boolean; publicVisible?: boolean }>;
  alerts?: {
    rules: unknown[];
    channels: unknown[];
  };
  webhooks?: unknown[];
  snippets?: Array<{
    name: string;
    category: SnippetCategory;
    command: string;
    description?: string;
    requiresSudo?: boolean;
  }>;
  buckets?: unknown[];
  backups?: {
    s3: unknown | null;
    policies: unknown[];
  };
  cloudflareApi?: unknown | null;
  ociConfig?: unknown | null;
}

export interface PanelConfigTransferDeps {
  vault: EncryptedSettingsService;
  preferences: PanelPreferencesService;
  healthChecks: HealthCheckService;
  alerts: AlertsService;
  webhooks: DeployWebhooksService;
  snippets: SnippetsService;
}

const BUNDLE_AAD = Buffer.from('vmcontrol-config-bundle-v1', 'utf8');
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

function deriveKey(
  passphrase: string,
  salt: Buffer,
  kdf: { N: number; r: number; p: number },
): Promise<Buffer> {
  if (kdf.N < 16384 || kdf.N > 65536 || kdf.r < 1 || kdf.r > 16 || kdf.p < 1 || kdf.p > 8) {
    throw new ValidationError('Parâmetros KDF do arquivo fora dos limites seguros.');
  }
  return new Promise((resolve, reject) => {
    crypto.scrypt(passphrase, salt, 32, { N: kdf.N, r: kdf.r, p: kdf.p }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export class PanelConfigTransferService {
  constructor(private readonly deps: PanelConfigTransferDeps) {}

  private buildSummary(payload: DecryptedBundlePayload): ConfigBundleSummary {
    return {
      createdAt: payload.createdAt,
      sourceHost: payload.sourceHost,
      includeSecrets: payload.includeSecrets,
      counts: {
        preferences: Boolean(payload.preferences),
        statusPage: Boolean(payload.statusPage),
        healthChecks: Array.isArray(payload.healthChecks) ? payload.healthChecks.length : 0,
        alertRules: Array.isArray(payload.alerts?.rules) ? payload.alerts!.rules.length : 0,
        alertChannels: Array.isArray(payload.alerts?.channels) ? payload.alerts!.channels.length : 0,
        webhooks: Array.isArray(payload.webhooks) ? payload.webhooks.length : 0,
        snippets: Array.isArray(payload.snippets) ? payload.snippets.length : 0,
        buckets: Array.isArray(payload.buckets) ? payload.buckets.length : 0,
        backupPolicies: Array.isArray(payload.backups?.policies)
          ? payload.backups!.policies.length
          : 0,
        hasBackupS3: Boolean(payload.backups?.s3),
        hasCloudflareApi: Boolean(payload.cloudflareApi),
        hasOciConfig: Boolean(payload.ociConfig),
      },
    };
  }

  async exportBundle(body: ExportConfigBundleBody): Promise<ExportConfigBundleResponse> {
    const includeSecrets = Boolean(body.includeSecrets);
    const createdAt = new Date().toISOString();
    const sourceHost = os.hostname();

    const [
      preferences,
      statusPage,
      healthChecks,
      alertsData,
      webhooksData,
      snippetsList,
      bucketsRaw,
      backupS3Raw,
      backupPoliciesRaw,
      cloudflareRaw,
      ociRaw,
    ] = await Promise.all([
      this.deps.preferences.get(),
      this.deps.healthChecks.getStatusPageConfig(),
      this.deps.healthChecks.exportTargetsForTransfer(),
      this.deps.alerts.exportForTransfer(includeSecrets),
      this.deps.webhooks.exportForTransfer(includeSecrets),
      this.deps.snippets.list().catch(() => []),
      includeSecrets ? this.deps.vault.getSecret<unknown[]>('buckets:connections', []) : Promise.resolve([]),
      includeSecrets ? this.deps.vault.getSecret<unknown | null>('backups:s3', null) : Promise.resolve(null),
      this.deps.vault.getSecret<unknown[]>('backups:policies', []),
      includeSecrets ? this.deps.vault.getSecret<unknown | null>('cloudflare:api', null) : Promise.resolve(null),
      includeSecrets ? this.deps.vault.getSecret<unknown | null>('oci.config.v1', null) : Promise.resolve(null),
    ]);

    const payload: DecryptedBundlePayload = {
      format: 'vmcontrol-config-bundle-v1',
      createdAt,
      sourceHost,
      includeSecrets,
      preferences,
      statusPage,
      healthChecks,
      alerts: alertsData,
      webhooks: webhooksData,
      snippets: snippetsList.map((s) => ({
        name: s.name,
        category: s.category,
        command: s.command,
        description: s.description,
        requiresSudo: s.requiresSudo,
      })),
      buckets: bucketsRaw,
      backups: {
        s3: backupS3Raw,
        policies: backupPoliciesRaw,
      },
      cloudflareApi: cloudflareRaw,
      ociConfig: ociRaw,
    };

    const salt = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const key = await deriveKey(body.passphrase, salt, SCRYPT_PARAMS);

    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(BUNDLE_AAD);
    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const bundle: EncryptedConfigBundle = {
      format: 'vmcontrol-config-bundle-v1',
      version: 1,
      createdAt,
      sourceHost,
      includeSecrets,
      kdf: {
        alg: 'scrypt',
        salt: salt.toString('base64'),
        ...SCRYPT_PARAMS,
      },
      cipher: 'aes-256-gcm',
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };

    const stamp = createdAt.slice(0, 10);
    return {
      fileName: `vmcontrol-config-${sourceHost.replace(/[^a-zA-Z0-9_-]/g, '') || 'vm'}-${stamp}.vmc.json`,
      bundle,
      summary: this.buildSummary(payload),
    };
  }

  private async decryptBundle(
    bundle: EncryptedConfigBundle,
    passphrase: string,
  ): Promise<DecryptedBundlePayload> {
    try {
      const salt = Buffer.from(bundle.kdf.salt, 'base64');
      const iv = Buffer.from(bundle.iv, 'base64');
      const authTag = Buffer.from(bundle.authTag, 'base64');
      const ciphertext = Buffer.from(bundle.ciphertext, 'base64');
      const key = await deriveKey(passphrase, salt, bundle.kdf);

      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(BUNDLE_AAD);
      decipher.setAuthTag(authTag);
      const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(plain) as DecryptedBundlePayload;
      if (parsed.format !== 'vmcontrol-config-bundle-v1') {
        throw new Error('Formato interno inválido.');
      }
      return parsed;
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      throw new ValidationError(
        'Não foi possível descriptografar o arquivo. Verifique se a frase-senha está correta ou se o arquivo foi alterado.',
      );
    }
  }

  async previewImport(body: ImportConfigPreviewBody): Promise<ConfigBundleSummary> {
    const payload = await this.decryptBundle(body.bundle, body.passphrase);
    return this.buildSummary(payload);
  }

  async applyImport(body: ImportConfigApplyBody): Promise<ImportConfigApplyResult> {
    const payload = await this.decryptBundle(body.bundle, body.passphrase);
    const chosen = new Set<ConfigBundleSection>(body.sections);
    const restored: Record<string, string> = {};

    if (chosen.has('preferences') && payload.preferences) {
      await this.deps.preferences.update(payload.preferences);
      restored.preferences = 'Preferências globais restauradas';
    }

    if (chosen.has('statusPage') && payload.statusPage) {
      await this.deps.healthChecks.updateStatusPageConfig(payload.statusPage);
      restored.statusPage = 'Configuração da Status Page restaurada';
    }

    if (chosen.has('healthChecks') && Array.isArray(payload.healthChecks)) {
      const res = await this.deps.healthChecks.importTargetsFromTransfer(payload.healthChecks);
      restored.healthChecks = `${res.imported} criado(s), ${res.updated} atualizado(s)`;
    }

    if (chosen.has('alerts') && payload.alerts) {
      const res = await this.deps.alerts.importFromTransfer(
        payload.alerts as Parameters<AlertsService['importFromTransfer']>[0],
      );
      restored.alerts = `${res.rulesRestored} regra(s), ${res.channelsRestored} canal(is)`;
    }

    if (chosen.has('webhooks') && Array.isArray(payload.webhooks)) {
      const res = await this.deps.webhooks.importFromTransfer(
        payload.webhooks as Parameters<DeployWebhooksService['importFromTransfer']>[0],
      );
      restored.webhooks = `${res.restored} webhook(s) restaurado(s)`;
    }

    if (chosen.has('snippets') && Array.isArray(payload.snippets)) {
      let created = 0;
      const existing = await this.deps.snippets.list().catch(() => []);
      const existingNames = new Set(existing.map((s) => s.name.toLowerCase()));
      for (const s of payload.snippets.slice(0, 100)) {
        if (existingNames.has(s.name.toLowerCase())) continue;
        try {
          await this.deps.snippets.create({
            name: s.name,
            category: s.category,
            command: s.command,
            description: s.description ?? '',
            requiresSudo: Boolean(s.requiresSudo),
          });
          created += 1;
        } catch {
          // ignora se MongoDB desconectado
        }
      }
      restored.snippets = `${created} novo(s) snippet(s) importado(s)`;
    }

    if (chosen.has('buckets') && Array.isArray(payload.buckets) && payload.buckets.length > 0) {
      await this.deps.vault.setSecret('buckets:connections', payload.buckets);
      restored.buckets = `${payload.buckets.length} conexão(ões) S3 restaurada(s)`;
    }

    if (chosen.has('backups') && payload.backups) {
      const parts: string[] = [];
      if (payload.backups.s3) {
        await this.deps.vault.setSecret('backups:s3', payload.backups.s3);
        parts.push('credenciais S3');
      }
      if (Array.isArray(payload.backups.policies) && payload.backups.policies.length > 0) {
        await this.deps.vault.setSecret('backups:policies', payload.backups.policies);
        parts.push(`${payload.backups.policies.length} política(s)`);
      }
      restored.backups = parts.length > 0 ? parts.join(' + ') : 'nada para restaurar';
    }

    if (chosen.has('cloudflare') && payload.cloudflareApi) {
      await this.deps.vault.setSecret('cloudflare:api', payload.cloudflareApi);
      restored.cloudflare = 'Configuração da API Cloudflare restaurada';
    }

    if (chosen.has('oci') && payload.ociConfig) {
      await this.deps.vault.setSecret('oci.config.v1', payload.ociConfig);
      restored.oci = 'Configuração da Oracle Cloud (OCI) restaurada';
    }

    return { ok: true, restored };
  }
}
