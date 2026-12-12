import { describe, expect, it } from 'vitest';
import { PathDeniedError, ValidationError } from '../errors/app-error.js';
import {
  assertSafeArchiveEntries,
  assertSafeBackupFileName,
  assertSafeModFileName,
  assertSafeRconCommand,
  assertSafeVerboseArchiveListing,
  parsePropertiesFile,
  serializePropertiesFile,
} from './file-archive-policy.js';

describe('FileArchivePolicy & Minecraft OWASP guards', () => {
  it('bloqueia Zip Slip com traversal ".." e caminhos absolutos', () => {
    expect(() => assertSafeArchiveEntries(['world/level.dat', 'world/region/r.0.0.mca'])).not.toThrow();
    expect(() => assertSafeArchiveEntries(['../../etc/cron.d/pwn'])).toThrow(PathDeniedError);
    expect(() => assertSafeArchiveEntries(['/etc/passwd'])).toThrow(PathDeniedError);
    expect(() => assertSafeArchiveEntries(['world\\..\\..\\evil.sh'])).toThrow(PathDeniedError);

    // Listagem verbosa TAR/ZIP: bloqueia symlinks/hardlinks e aceita arquivos normais
    expect(() =>
      assertSafeVerboseArchiveListing(
        'drwxr-xr-x ubuntu/ubuntu 0 2026-11-28 10:00 world/\n-rw-r--r-- ubuntu/ubuntu 123 2026-11-28 10:00 world/level.dat\n',
        'tar',
      ),
    ).not.toThrow();
    expect(() =>
      assertSafeVerboseArchiveListing(
        'lrwxrwxrwx ubuntu/ubuntu 0 2026-11-28 10:00 escape -> /home/ubuntu/.ssh\n',
        'tar',
      ),
    ).toThrow(PathDeniedError);
    expect(() =>
      assertSafeVerboseArchiveListing(
        'Archive: test.zip\nZip file size: 200 bytes, number of entries: 1\nlrwxrwxrwx  2.0 unx       10 b- stor 26-Nov-28 12:00 escape\n1 file, 10 bytes uncompressed\n',
        'zip',
      ),
    ).toThrow(PathDeniedError);

    // Aceita modos DOS/Windows (7 caracteres) e rejeita traversal em arquivos ZIP Windows (fail-closed)
    expect(() =>
      assertSafeVerboseArchiveListing(
        'Archive: win.zip\nZip file size: 100 bytes, number of entries: 1\n-rw-a--     2.0 fat      123 b- defN 26-Nov-28 12:00 docs/readme.txt\n1 file, 123 bytes uncompressed\n',
        'zip',
      ),
    ).not.toThrow();
    expect(() =>
      assertSafeVerboseArchiveListing(
        'Archive: evil.zip\nZip file size: 100 bytes, number of entries: 1\n-rw-a--     2.0 fat      123 b- defN 26-Nov-28 12:00 ../../evil.sh\n1 file, 123 bytes uncompressed\n',
        'zip',
      ),
    ).toThrow(PathDeniedError);

    // Fail-closed em linha desconhecida + proteção contra Zip Bomb (> 2 GiB)
    expect(() =>
      assertSafeVerboseArchiveListing('UNRECOGNIZED_FORMAT ../../pwn\n', 'tar'),
    ).toThrow(ValidationError);
    expect(() =>
      assertSafeVerboseArchiveListing(
        '-rw-r--r-- ubuntu/ubuntu 3000000000 2026-11-28 10:00 bomb.bin\n',
        'tar',
      ),
    ).toThrow(ValidationError);
  });

  it('valida nomes seguros de backups (.tar.gz) e mods (.jar)', () => {
    expect(assertSafeBackupFileName('world_2026-11-28_10-00-00.tar.gz')).toBe(
      'world_2026-11-28_10-00-00.tar.gz',
    );
    expect(() => assertSafeBackupFileName('../etc/passwd.tar.gz')).toThrow(ValidationError);
    expect(() => assertSafeBackupFileName('hack.sh')).toThrow(ValidationError);

    expect(assertSafeModFileName('sodium-fabric-0.6.0.jar')).toBe('sodium-fabric-0.6.0.jar');
    expect(assertSafeModFileName('[1.20.1]SecurityCraft-v1.9.jar')).toBe('[1.20.1]SecurityCraft-v1.9.jar');
    expect(() => assertSafeModFileName('../../evil.jar')).toThrow(ValidationError);
    expect(() => assertSafeModFileName('script.sh')).toThrow(ValidationError);
  });

  it('sanitiza comandos RCON contra caracteres de controle, quebras de linha e flags', () => {
    expect(assertSafeRconCommand('/list')).toBe('list');
    expect(assertSafeRconCommand('say Servidor reiniciando em 1 minuto')).toBe(
      'say Servidor reiniciando em 1 minuto',
    );
    expect(() => assertSafeRconCommand('--host=evil.com')).toThrow(ValidationError);
    expect(() => assertSafeRconCommand('list\nstop')).toThrow(ValidationError);
    expect(() => assertSafeRconCommand('list\0evil')).toThrow(ValidationError);
  });

  it('faz parse e atualização de server.properties preservando comentários', () => {
    const raw = '# Minecraft server properties\nmotd=Bem-vindo\nmax-players=20\n';
    const parsed = parsePropertiesFile(raw);
    expect(parsed).toEqual([
      { key: 'motd', value: 'Bem-vindo' },
      { key: 'max-players', value: '20' },
    ]);

    const updated = serializePropertiesFile(raw, [
      { key: 'motd', value: 'Novo Mundo' },
      { key: 'max-players', value: '30' },
      { key: 'white-list', value: 'true' },
    ]);
    expect(updated).toContain('# Minecraft server properties');
    expect(updated).toContain('motd=Novo Mundo');
    expect(updated).toContain('max-players=30');
    expect(updated).toContain('white-list=true');
  });
});
