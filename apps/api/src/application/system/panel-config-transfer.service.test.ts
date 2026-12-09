import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MongoManager } from '../../infrastructure/database/mongo.js';
import { CryptoVault } from '../../infrastructure/security/crypto-vault.js';
import { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';
import { DeployWebhooksService } from '../host/deploy-webhooks.service.js';
import { AlertsService } from '../monitoring/alerts.service.js';
import { HealthCheckService } from '../monitoring/health-check.service.js';
import { SnippetsService } from '../snippets/snippets.service.js';
import { PanelConfigTransferService } from './panel-config-transfer.service.js';
import { PanelPreferencesService } from './panel-preferences.service.js';

describe('PanelConfigTransferService — AES-256-GCM Export/Preview/Import', () => {
  let tmpDir: string;
  let service: PanelConfigTransferService;
  let preferences: PanelPreferencesService;
  let healthChecks: HealthCheckService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-cfg-transfer-'));
    const mongo = new MongoManager('');
    const localStore = new LocalSecurityStore(path.join(tmpDir, 'security.json'));
    const vault = new CryptoVault('test-vault-secret-0123456789abcdef0123456789');
    const encryptedSettings = new EncryptedSettingsService(vault, mongo, localStore);
    preferences = new PanelPreferencesService(900, mongo, localStore);
    healthChecks = new HealthCheckService(mongo, 60_000, { vault: encryptedSettings });
    const alerts = new AlertsService({
      mongo,
      vault: encryptedSettings,
      metrics: {} as never,
      healthChecks,
      cloudflare: {} as never,
      systemd: {} as never,
      k8sWorkloads: {} as never,
      networkSecurity: {} as never,
    });
    const webhooks = new DeployWebhooksService({
      vault: encryptedSettings,
      gitRepos: { listRepos: async () => [] } as never,
      systemd: {} as never,
      k8sWorkloads: {} as never,
      dockerCompose: {} as never,
      audit: { record: async () => undefined } as never,
    });
    const snippets = new SnippetsService(mongo);

    service = new PanelConfigTransferService({
      vault: encryptedSettings,
      preferences,
      healthChecks,
      alerts,
      webhooks,
      snippets,
    });
  });

  afterEach(() => {
    healthChecks.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exporta criptografado, valida prévia, rejeita senha errada/adulteração e restaura seções', async () => {
    await preferences.update({ displayTimezone: 'Europe/Lisbon', sudoTtlSeconds: 1800 });
    await healthChecks.updateStatusPageConfig({
      enabled: true,
      title: 'Status Homelab',
      subtitle: 'Monitoramento em tempo real',
    });

    const exported = await service.exportBundle({
      passphrase: 'minha-frase-secreta-super-forte',
      includeSecrets: true,
    });

    expect(exported.bundle.format).toBe('vmcontrol-config-bundle-v1');
    expect(exported.bundle.cipher).toBe('aes-256-gcm');
    expect(exported.summary.counts.preferences).toBe(true);
    expect(exported.summary.counts.statusPage).toBe(true);

    // Senha errada falha com ValidationError
    await expect(
      service.previewImport({
        passphrase: 'senha-completamente-errada',
        bundle: exported.bundle,
      }),
    ).rejects.toThrow(/descriptografar/i);

    // Adulteração do ciphertext falha na autenticação GCM
    const tampered = {
      ...exported.bundle,
      ciphertext: Buffer.from('adulterado').toString('base64'),
    };
    await expect(
      service.previewImport({
        passphrase: 'minha-frase-secreta-super-forte',
        bundle: tampered,
      }),
    ).rejects.toThrow(/descriptografar/i);

    // Altera estado local e restaura do backup criptografado
    await preferences.update({ displayTimezone: 'UTC', sudoTtlSeconds: 300 });
    await healthChecks.updateStatusPageConfig({ enabled: false, title: 'Outro' });

    const preview = await service.previewImport({
      passphrase: 'minha-frase-secreta-super-forte',
      bundle: exported.bundle,
    });
    expect(preview.counts.preferences).toBe(true);

    const applied = await service.applyImport({
      passphrase: 'minha-frase-secreta-super-forte',
      bundle: exported.bundle,
      sections: ['preferences', 'statusPage'],
    });
    expect(applied.ok).toBe(true);
    expect((await preferences.get()).displayTimezone).toBe('Europe/Lisbon');
    expect((await preferences.get()).sudoTtlSeconds).toBe(1800);
    expect((await healthChecks.getStatusPageConfig()).title).toBe('Status Homelab');
    expect((await healthChecks.getStatusPageConfig()).enabled).toBe(true);
  });
});
