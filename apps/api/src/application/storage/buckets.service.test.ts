import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ForbiddenError, ValidationError } from '../../domain/errors/app-error.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import { BucketsService } from './buckets.service.js';

function createMemoryVault(): EncryptedSettingsService {
  const map = new Map<string, unknown>();
  return {
    getSecret: async <T>(key: string, fallback: T): Promise<T> =>
      (map.has(key) ? (map.get(key) as T) : fallback),
    setSecret: async (key: string, value: unknown): Promise<void> => {
      map.set(key, value);
    },
  } as unknown as EncryptedSettingsService;
}

describe('BucketsService', () => {
  it('salva conexões criptografadas, mascara credenciais e preserva secret ao editar', async () => {
    const svc = new BucketsService(createMemoryVault());

    const created = await svc.upsertConnection({
      name: 'Garage Faculdade',
      provider: 'garage',
      endpoint: 'garage.faculdade.edu.br',
      port: 3900,
      useSsl: true,
      publicUrl: 'https://cdn.faculdade.edu.br/rotardv',
      region: 'garage',
      bucket: 'rotardv',
      accessKeyId: 'GK8f1234567890abcd',
      secretAccessKey: 'secret-super-confidencial',
      forcePathStyle: true,
      allowInsecureTls: false,
      readOnly: false,
    });

    expect(created.id).toMatch(/^bkt_/);
    expect(created.resolvedEndpointUrl).toBe('https://garage.faculdade.edu.br:3900');
    expect(created.accessKeyIdPreview).toContain('GK8f');
    expect(created.accessKeyIdPreview).not.toBe('GK8f1234567890abcd');
    expect(created.hasSecretKey).toBe(true);
    expect('secretAccessKey' in created).toBe(false);

    // Editar sem reenviar accessKeyId / secretAccessKey preserva as credenciais
    const updated = await svc.upsertConnection({
      id: created.id,
      name: 'Garage RotaRDV Prod',
      provider: 'garage',
      endpoint: 'garage.faculdade.edu.br',
      port: 3900,
      useSsl: true,
      publicUrl: 'https://cdn.faculdade.edu.br/rotardv',
      region: 'garage',
      bucket: 'rotardv',
      forcePathStyle: true,
      allowInsecureTls: false,
      readOnly: true,
    });

    expect(updated.name).toBe('Garage RotaRDV Prod');
    expect(updated.readOnly).toBe(true);
    expect(updated.hasSecretKey).toBe(true);

    // Conexão somente leitura bloqueia escrita e exclusão
    await expect(
      svc.createFolder(updated.id, 'testes/'),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      svc.uploadObject(updated.id, '', 'a.txt', Readable.from(Buffer.from('oi'))),
    ).rejects.toThrow(ForbiddenError);
    await expect(svc.deleteObject(updated.id, 'a.txt')).rejects.toThrow(ForbiddenError);

    // Presign funciona mesmo em modo somente leitura
    const presigned = await svc.presignObject(updated.id, 'docs/relatorio.pdf', 300);
    expect(presigned.url).toContain('https://garage.faculdade.edu.br:3900/rotardv/docs/relatorio.pdf');

    // Remover conexão
    await svc.deleteConnection(updated.id);
    expect(await svc.listConnections()).toEqual([]);
  });

  it('rejeita endpoints SSRF e chaves com path traversal', async () => {
    const svc = new BucketsService(createMemoryVault());

    await expect(
      svc.upsertConnection({
        name: 'Inválido',
        provider: 'garage',
        endpoint: '127.0.0.1',
        port: 3900,
        useSsl: false,
        publicUrl: '',
        region: 'garage',
        bucket: 'rotardv',
        accessKeyId: 'GK1234',
        secretAccessKey: 'SECRET',
        forcePathStyle: true,
        allowInsecureTls: false,
        readOnly: false,
      }),
    ).rejects.toThrow(ValidationError);

    const okConn = await svc.upsertConnection({
      name: 'Garage OK',
      provider: 'garage',
      endpoint: 's3.universidade.edu.br',
      port: 3900,
      useSsl: true,
      publicUrl: '',
      region: 'garage',
      bucket: 'rotardv',
      accessKeyId: 'GK123456',
      secretAccessKey: 'SECRET123456',
      forcePathStyle: true,
      allowInsecureTls: false,
      readOnly: false,
    });

    await expect(svc.deleteObject(okConn.id, '../segredo.txt')).rejects.toThrow(ValidationError);
    await expect(svc.renameObject(okConn.id, 'a.txt', 'a.txt')).rejects.toThrow(ValidationError);
  });
});
