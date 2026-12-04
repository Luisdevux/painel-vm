import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MongoManager } from '../../infrastructure/database/mongo.js';
import { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';
import { LocalAuthService } from './local-auth.service.js';

const tmpDirs: string[] = [];

function createTestService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmc-local-auth-'));
  tmpDirs.push(dir);
  const store = new LocalSecurityStore(path.join(dir, 'security.json'));
  const mongo = new MongoManager('');
  const service = new LocalAuthService('test-super-secret-key-for-local-auth-0123456789', 3600, mongo, store);
  return { service, store, mongo };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('LocalAuthService', () => {
  it('permite setup inicial único, login, verificação de cookie e bloqueio de segundo setup', async () => {
    const { service } = createTestService();
    expect(await service.isSetupRequired()).toBe(true);

    const setup = await service.setupInitialOwner('Admin@Example.com', 'SenhaForte123!');
    expect(setup.email).toBe('admin@example.com');
    expect(await service.isSetupRequired()).toBe(false);
    expect(service.isLocalOwner('admin@example.com')).toBe(true);

    // Segundo setup deve falhar com Conflict
    await expect(service.setupInitialOwner('outro@example.com', 'OutraSenha123!')).rejects.toThrow(/já foi configurada/i);

    // Cookie válido autentica
    const verified = await service.verifySessionCookie(setup.token);
    expect(verified.email).toBe('admin@example.com');

    // Login com senha correta funciona
    const loginRes = await service.login('admin@example.com', 'SenhaForte123!', '127.0.0.1');
    expect(loginRes.email).toBe('admin@example.com');

    // Troca de senha invalida cookie anterior
    const rotated = await service.changeOwnPassword('admin@example.com', 'SenhaForte123!', 'NovaSenhaForte456!');
    await expect(service.verifySessionCookie(setup.token)).rejects.toThrow(/revogada/i);
    expect((await service.verifySessionCookie(rotated.token)).email).toBe('admin@example.com');
  });

  it('bloqueia brute-force após 5 tentativas inválidas', async () => {
    const { service } = createTestService();
    await service.setupInitialOwner('owner@example.com', 'SenhaCorreta999');

    for (let i = 0; i < 4; i++) {
      await expect(service.login('owner@example.com', 'errada', '10.0.0.1')).rejects.toThrow(/inválidos/i);
    }
    await expect(service.login('owner@example.com', 'errada', '10.0.0.1')).rejects.toThrow(/bloqueado/i);
    await expect(service.login('owner@example.com', 'SenhaCorreta999', '10.0.0.1')).rejects.toThrow(/Muitas tentativas/i);
  });
});
