import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MongoManager } from '../database/mongo.js';
import { CryptoVault, maskSecretValue, maskWebhookUrl } from './crypto-vault.js';
import { EncryptedSettingsService } from './encrypted-settings.service.js';
import { LocalSecurityStore } from './local-security-store.js';

describe('CryptoVault & EncryptedSettingsService', () => {
  it('criptografa e descriptografa JSON com integridade AES-256-GCM', () => {
    const vault = new CryptoVault('super-secret-master-key-0123456789abcdef');
    const payload = { webhookUrl: 'https://discord.com/api/webhooks/123/secret', enabled: true };
    const encrypted = vault.encryptJson(payload);

    expect(encrypted.startsWith('v1:')).toBe(true);
    expect(encrypted).not.toContain('secret');
    expect(vault.decryptJson(encrypted)).toEqual(payload);

    // Tampering deve falhar na tag GCM
    const tampered = `${encrypted.slice(0, -2)}AA`;
    expect(() => vault.decryptJson(tampered)).toThrow();

    // Outra chave não descriptografa
    const otherVault = new CryptoVault('different-secret-master-key-9876543210');
    expect(() => otherVault.decryptJson(encrypted)).toThrow();
  });

  it('mascara segredos e URLs de webhook sem expor token', () => {
    expect(maskSecretValue('123456:ABCDEFGH_SECRET_TOKEN', 6, 4)).toBe('123456••••OKEN');
    expect(maskWebhookUrl('https://discord.com/api/webhooks/999/SuperSecretWebhookToken')).toBe(
      'https://discord.com/api/webhooks/999/Supe••••oken',
    );
  });

  it('persiste e recupera segredos no armazenamento local 0600 quando Mongo está offline', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-vault-test-'));
    try {
      const storePath = path.join(tmp, 'security.json');
      const store = new LocalSecurityStore(storePath);
      const vault = new CryptoVault('test-master-secret-key-0123456789abcdef');
      const mongo = new MongoManager('');
      const service = new EncryptedSettingsService(vault, mongo, store);

      await service.setSecret('cloudflare.api', { apiToken: 'cf-top-secret-token' });

      // Conteúdo em disco deve estar criptografado (não em plaintext)
      const rawFile = fs.readFileSync(storePath, 'utf8');
      expect(rawFile).not.toContain('cf-top-secret-token');

      // Nova instância lendo do disco deve recuperar o valor original
      const service2 = new EncryptedSettingsService(vault, mongo, new LocalSecurityStore(storePath));
      const recovered = await service2.getSecret<{ apiToken: string } | null>('cloudflare.api', null);
      expect(recovered).toEqual({ apiToken: 'cf-top-secret-token' });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
