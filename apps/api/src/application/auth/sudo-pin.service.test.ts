import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ForbiddenError,
  PinLockedError,
  PinNotConfiguredError,
  ValidationError,
} from '../../domain/errors/app-error.js';
import { MongoManager } from '../../infrastructure/database/mongo.js';
import { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';
import { SudoPinService } from './sudo-pin.service.js';

describe('SudoPinService', () => {
  let tmpDir: string;
  let store: LocalSecurityStore;
  let mongo: MongoManager;
  let service: SudoPinService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-pin-test-'));
    store = new LocalSecurityStore(path.join(tmpDir, 'security.json'));
    mongo = new MongoManager(''); // Modo offline/fallback local
    service = new SudoPinService('super-secret-hmac-key-for-unit-tests-123456', 300, mongo, store, {
      isOwner: (email) => email.toLowerCase() === 'owner@test.com',
    });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('configura PINs pessoais independentes por e-mail e isola sessões', async () => {
    expect(await service.isPinConfigured('owner@test.com')).toBe(false);
    expect(await service.isPinConfigured('colega@test.com')).toBe(false);

    await service.setupInitialPin('owner@test.com', '123456');
    expect(await service.isPinConfigured('owner@test.com')).toBe(true);
    expect(await service.isPinConfigured('colega@test.com')).toBe(false);

    // Impede sobrescrever PIN inicial do próprio e-mail
    await expect(service.setupInitialPin('owner@test.com', '654321')).rejects.toThrow(ValidationError);

    // Segundo e-mail cria seu próprio PIN pessoal independente
    await service.setupInitialPin('colega@test.com', 'abcdef');
    expect(await service.isPinConfigured('colega@test.com')).toBe(true);

    const ownerUnlock = await service.unlock('owner@test.com', '123456');
    const colegaUnlock = await service.unlock('colega@test.com', 'abcdef');

    expect(ownerUnlock.status.active).toBe(true);
    expect(service.verifySudoCookie(ownerUnlock.token, 'owner@test.com').active).toBe(true);
    expect(service.verifySudoCookie(ownerUnlock.token, 'colega@test.com').active).toBe(false);
    expect(service.verifySudoCookie(`${ownerUnlock.token}tampered`, 'owner@test.com').active).toBe(false);

    // Troca de PIN do colega revoga IMEDIATAMENTE o cookie do colega (mesmo no mesmo segundo),
    // mas mantém a sessão do owner intacta
    await service.changePin('colega@test.com', 'abcdef', 'novoPin99');
    expect(service.verifySudoCookie(colegaUnlock.token, 'colega@test.com').active).toBe(false);
    expect(service.verifySudoCookie(ownerUnlock.token, 'owner@test.com').active).toBe(true);
  });

  it('migra PIN legado apenas para o Owner e nunca vaza para outros e-mails', async () => {
    const legacyHash = await service.hashPin('legacy123');
    store.patch({ pinHash: legacyHash, pinUpdatedAt: new Date().toISOString() });

    const migratedSvc = new SudoPinService(
      'super-secret-hmac-key-for-unit-tests-123456',
      300,
      mongo,
      store,
      { isOwner: (email) => email.toLowerCase() === 'owner@test.com' },
    );

    expect(await migratedSvc.isPinConfigured('owner@test.com')).toBe(true);
    expect(await migratedSvc.isPinConfigured('colega@test.com')).toBe(false);
    await expect(migratedSvc.unlock('colega@test.com', 'legacy123')).rejects.toThrow(
      PinNotConfiguredError,
    );

    // Primeiro unlock do Owner promove automaticamente o PIN legado para userPins e limpa o campo legado
    const unlocked = await migratedSvc.unlock('owner@test.com', 'legacy123');
    expect(unlocked.status.active).toBe(true);
    expect(migratedSvc.verifySudoCookie(unlocked.token, 'owner@test.com').active).toBe(true);
    const saved = store.read();
    expect(saved.pinHash).toBeNull();
    expect(saved.userPins?.['owner@test.com']?.pinHash).toBeTruthy();
  });

  it('permite Owner resetar o PIN de outro usuário revogando sessão ativa e exigindo novo PIN', async () => {
    await service.setupInitialPin('colega@test.com', '111222');
    const { token } = await service.unlock('colega@test.com', '111222');
    expect(service.verifySudoCookie(token, 'colega@test.com').active).toBe(true);

    await service.resetUserPin('colega@test.com', 'owner@test.com');
    expect(service.verifySudoCookie(token, 'colega@test.com').active).toBe(false);

    const summary = await service.getUserPinSummary('colega@test.com');
    expect(summary.pinConfigured).toBe(false);
    expect(summary.pinResetRequired).toBe(true);

    await service.setupInitialPin('colega@test.com', '333444');
    const afterSetup = await service.getUserPinSummary('colega@test.com');
    expect(afterSetup.pinConfigured).toBe(true);
    expect(afterSetup.pinResetRequired).toBe(false);
  });

  it('bloqueia após 5 tentativas incorretas consecutivas e rejeita hashes malformados', async () => {
    await service.setupInitialPin('owner@test.com', '987654');

    for (let i = 0; i < 5; i++) {
      await expect(service.unlock('owner@test.com', 'wrong-pin')).rejects.toThrow(ForbiddenError);
    }

    await expect(service.unlock('owner@test.com', '987654')).rejects.toThrow(PinLockedError);

    // Hardening verifyPinHash contra hashes corrompidos ou hex vazio
    expect(await service.verifyPinHash('qualquer', 'scrypt$16384$8$1$0123456789abcdef$zzzz')).toBe(false);
    expect(await service.verifyPinHash('qualquer', 'scrypt$99999999$8$1$0123456789abcdef$abcd')).toBe(false);
    expect(await service.verifyPinHash('qualquer', 'scrypt$16384$8$1$short$')).toBe(false);
  });
});
