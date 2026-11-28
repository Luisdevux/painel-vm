import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ForbiddenError, PinLockedError, ValidationError } from '../../domain/errors/app-error.js';
import { MongoManager } from '../../infrastructure/database/mongo.js';
import { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';
import { SudoPinService } from './sudo-pin.service.js';

describe('SudoPinService', () => {
  let tmpDir: string;
  let service: SudoPinService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-pin-test-'));
    const store = new LocalSecurityStore(path.join(tmpDir, 'security.json'));
    const mongo = new MongoManager(''); // Modo offline/fallback local
    service = new SudoPinService('super-secret-hmac-key-for-unit-tests-123456', 300, mongo, store);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('configura PIN inicial, gera cookie assinado e valida por usuário', async () => {
    expect(await service.isPinConfigured()).toBe(false);
    await service.setupInitialPin('123456');
    expect(await service.isPinConfigured()).toBe(true);

    // Impede sobrescrever PIN inicial
    await expect(service.setupInitialPin('654321')).rejects.toThrow(ValidationError);

    const { token, status } = await service.unlock('luis@test:127.0.0.1', 'luis@test', '123456');
    expect(status.active).toBe(true);
    expect(service.verifySudoCookie(token, 'luis@test').active).toBe(true);
    // Cookie não vale para outro e-mail nem adulterado
    expect(service.verifySudoCookie(token, 'other@test').active).toBe(false);
    expect(service.verifySudoCookie(`${token}tampered`, 'luis@test').active).toBe(false);
  });

  it('bloqueia após 5 tentativas incorretas consecutivas', async () => {
    await service.setupInitialPin('987654');
    const key = 'luis@test:10.0.0.1';

    for (let i = 0; i < 5; i++) {
      await expect(service.unlock(key, 'luis@test', 'wrong-pin')).rejects.toThrow(ForbiddenError);
    }

    await expect(service.unlock(key, 'luis@test', '987654')).rejects.toThrow(PinLockedError);
  });
});
