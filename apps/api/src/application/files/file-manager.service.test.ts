import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PathDeniedError, SudoRequiredError } from '../../domain/errors/app-error.js';
import { CommandRunner } from '../../infrastructure/os/command-runner.js';
import { FileManagerService } from './file-manager.service.js';

describe('FileManagerService', () => {
  let tmpDir: string;
  let service: FileManagerService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-files-'));
    service = new FileManagerService(tmpDir, new CommandRunner());
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('cria, lista, lê, busca, renomeia e remove arquivos dentro do diretório base', async () => {
    await service.createDirectory('/projeto', false, false);
    await service.writeFile('/projeto/config.yaml', 'env: production\nport: 3005\n', false, false);

    const list = await service.listDirectory('/projeto', false, false);
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]!.name).toBe('config.yaml');

    const read = await service.readFile('/projeto/config.yaml', false, false);
    expect(read.isBinary).toBe(false);
    expect(read.content).toContain('port: 3005');

    const search = await service.searchFiles('/', 'production', false, false);
    expect(search.matches).toHaveLength(1);
    expect(search.matches[0]!.line).toBe(1);

    await service.renamePath('/projeto/config.yaml', '/projeto/app.yaml', false, false);
    const listAfter = await service.listDirectory('/projeto', false, false);
    expect(listAfter.entries[0]!.name).toBe('app.yaml');

    await service.deletePath('/projeto/app.yaml', false, false);
    const empty = await service.listDirectory('/projeto', false, false);
    expect(empty.entries).toHaveLength(0);
  });

  it('faz upload streaming seguro sanitizando o nome do arquivo', async () => {
    const res = await service.saveUploadedStream(
      '/',
      '../../evil-name.txt',
      Readable.from(['conteudo streaming ok']),
      false,
      false,
    );
    expect(res.name).toBe('evil-name.txt');
    expect(res.path).toBe('/evil-name.txt');
    const read = await service.readFile('/evil-name.txt', false, false);
    expect(read.content).toBe('conteudo streaming ok');

    const zipDl = await service.prepareDownload('/', false, false);
    expect(zipDl.isDirectory).toBe(true);
    expect(zipDl.contentType).toBe('application/zip');
    const chunks: Buffer[] = [];
    for await (const chunk of zipDl.stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const zipBuf = Buffer.concat(chunks);
    expect(zipBuf.subarray(0, 2).toString('ascii')).toBe('PK');
  });

  it('rejeita upload truncado (>512MiB) preservando arquivo original intacto', async () => {
    await service.writeFile('/keep.txt', 'original', false, false);
    const truncatedStream = Readable.from(['partial-data']) as Readable & { truncated?: boolean };
    truncatedStream.truncated = true;

    await expect(
      service.saveUploadedStream('/', 'keep.txt', truncatedStream, false, false),
    ).rejects.toMatchObject({ statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });

    const kept = await service.readFile('/keep.txt', false, false);
    expect(kept.content).toBe('original');
  });

  it('bloqueia path traversal e exige PIN para modo Raiz /', async () => {
    await expect(service.readFile('/../../etc/passwd', false, false)).rejects.toThrow(PathDeniedError);
    await expect(service.listDirectory('/etc', true, false)).rejects.toThrow(SudoRequiredError);
    await expect(service.deletePath('/', false, true)).rejects.toThrow(PathDeniedError);
  });
});
