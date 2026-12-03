import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ForbiddenError, ValidationError } from '../../domain/errors/app-error.js';
import { MongoManager } from '../../infrastructure/database/mongo.js';
import { LocalSecurityStore } from '../../infrastructure/security/local-security-store.js';
import { AllowedEmailsService } from './allowed-emails.service.js';

describe('AllowedEmailsService', () => {
  let tmpDir: string;
  let store: LocalSecurityStore;
  let mongo: MongoManager;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-emails-'));
    store = new LocalSecurityStore(path.join(tmpDir, 'security.json'));
    mongo = new MongoManager('');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('permite adicionar/remover e-mails dinâmicos em tempo real e persiste no fallback local', async () => {
    const svc = new AllowedEmailsService(['owner@example.com'], mongo, store);

    expect(await svc.isEmailAllowed('owner@example.com')).toBe(true);
    expect(await svc.isEmailAllowed('colega@example.com')).toBe(false);

    const afterAdd = await svc.add('Colega@Example.com');
    expect(afterAdd.emails).toHaveLength(2);
    expect(await svc.isEmailAllowed('colega@example.com')).toBe(true);

    // Nova instância recarrega do armazenamento local 0600
    const reloaded = new AllowedEmailsService(['owner@example.com'], mongo, store);
    expect(await reloaded.isEmailAllowed('colega@example.com')).toBe(true);

    await expect(reloaded.add('colega@example.com')).rejects.toThrow(ValidationError);

    const afterRemove = await reloaded.remove('colega@example.com', 'owner@example.com');
    expect(afterRemove.emails).toHaveLength(1);
    expect(await reloaded.isEmailAllowed('colega@example.com')).toBe(false);
  });

  it('bloqueia remoção do e-mail owner (.env) e do próprio usuário (anti-lockout)', async () => {
    const svc = new AllowedEmailsService(['owner@example.com'], mongo, store);
    await svc.add('admin2@example.com');

    await expect(svc.remove('owner@example.com', 'admin2@example.com')).rejects.toThrow(ForbiddenError);
    await expect(svc.remove('admin2@example.com', 'admin2@example.com')).rejects.toThrow(ForbiddenError);
  });

  it('previne auto-bloqueio ao ativar lista dinâmica sem e-mails no .env e identifica Owner corretamente', async () => {
    const svc = new AllowedEmailsService([], mongo, store, 'admin@example.com');
    expect(svc.isOwner('admin@example.com')).toBe(true);
    expect(svc.isOwner('colega@example.com')).toBe(false);

    const updated = await svc.add('colega@example.com', 'admin@example.com');
    expect(updated.restrictionActive).toBe(true);
    expect(await svc.isEmailAllowed('admin@example.com')).toBe(true);
    expect(await svc.isEmailAllowed('colega@example.com')).toBe(true);
  });
});
