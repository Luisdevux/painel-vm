import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PathDeniedError, SudoRequiredError } from '../errors/app-error.js';
import { PathPolicy } from './path-policy.js';

describe('PathPolicy', () => {
  let tmpRoot: string;
  let appDir: string;
  let outsideDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vmcontrol-path-test-'));
    appDir = path.join(tmpRoot, 'app-a');
    outsideDir = path.join(tmpRoot, 'secret-dir');
    fs.mkdirSync(appDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, 'config.yml'), 'ok: true\n');
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'top-secret\n');
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('permite caminhos válidos dentro do baseDir', () => {
    const resolved = PathPolicy.resolveSafePath({
      baseDir: appDir,
      requestedPath: 'config.yml',
    });
    expect(resolved).toBe(fs.realpathSync(path.join(appDir, 'config.yml')));
  });

  it('bloqueia path traversal com ../', () => {
    expect(() =>
      PathPolicy.resolveSafePath({
        baseDir: appDir,
        requestedPath: '../secret-dir/secret.txt',
      }),
    ).toThrow(PathDeniedError);
  });

  it('bloqueia byte nulo no caminho', () => {
    expect(() =>
      PathPolicy.resolveSafePath({
        baseDir: appDir,
        requestedPath: 'config.yml\0.txt',
      }),
    ).toThrow(PathDeniedError);
  });

  it('bloqueia fuga via link simbólico apontando para fora do baseDir', () => {
    const linkPath = path.join(appDir, 'escape-link');
    try {
      fs.symlinkSync(outsideDir, linkPath, 'junction');
    } catch {
      return; // Ambiente sem permissão para criar symlink
    }
    expect(() =>
      PathPolicy.resolveSafePath({
        baseDir: appDir,
        requestedPath: 'escape-link/secret.txt',
      }),
    ).toThrow(PathDeniedError);
  });

  it('bloqueia fuga via link simbólico pendente (dangling symlink) apontando para fora do baseDir', () => {
    const danglingLink = path.join(appDir, 'dangling-link.txt');
    const missingOutsideTarget = path.join(outsideDir, 'not-yet-created.txt');
    try {
      fs.symlinkSync(missingOutsideTarget, danglingLink, 'file');
    } catch {
      return; // Ambiente Windows sem Developer Mode para symlink de arquivo
    }
    expect(() =>
      PathPolicy.resolveSafePath({
        baseDir: appDir,
        requestedPath: 'dangling-link.txt',
        allowMissingLeaf: true,
      }),
    ).toThrow(PathDeniedError);
  });

  it('exige sudoActive para usar rootMode', () => {
    expect(() =>
      PathPolicy.resolveSafePath({
        baseDir: appDir,
        requestedPath: '/etc/hosts',
        rootMode: true,
        sudoActive: false,
      }),
    ).toThrow(SudoRequiredError);
  });

  it('bloqueia exclusão de diretórios críticos do sistema e do baseDir', () => {
    expect(() => PathPolicy.assertSafeDeleteTarget('/etc')).toThrow(PathDeniedError);
    expect(() => PathPolicy.assertSafeDeleteTarget('/')).toThrow(PathDeniedError);
    expect(() => PathPolicy.assertSafeDeleteTarget(appDir, appDir)).toThrow(PathDeniedError);
  });
});
