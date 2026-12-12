import path from 'node:path';
import { PathDeniedError, ValidationError } from '../errors/app-error.js';

const SAFE_SINGLE_FILENAME_RE = /^[a-zA-Z0-9._ -]{1,255}$/;
const SAFE_BACKUP_NAME_RE = /^[a-zA-Z0-9._-]{1,180}\.(tar\.gz|tgz)$/i;
const SAFE_MOD_NAME_RE = /^[a-zA-Z0-9._+ ()[\]-]{1,200}\.jar$/i;

/**
 * OWASP A01 / CWE-22 (Zip Slip): valida cada entrada listada de um arquivo tar/zip antes de extrair.
 */
export function assertSafeArchiveEntries(entries: readonly string[], maxEntries = 50_000): void {
  if (entries.length === 0) {
    throw new ValidationError('O arquivo compactado está vazio.');
  }
  if (entries.length > maxEntries) {
    throw new ValidationError(`Arquivo excede o limite de segurança de ${maxEntries.toLocaleString('pt-BR')} entradas.`);
  }

  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    if (entry.includes('\0')) {
      throw new PathDeniedError('Entrada de arquivo compactado contém byte nulo.');
    }
    const normalized = entry.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
      throw new PathDeniedError(`Zip Slip bloqueado: entrada com caminho absoluto (${entry}).`);
    }
    const segments = normalized.split('/');
    if (segments.some((seg) => seg === '..')) {
      throw new PathDeniedError(`Zip Slip bloqueado: entrada com traversal ".." (${entry}).`);
    }
  }
}

const MAX_ARCHIVE_EXTRACTED_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB anti-Zip Bomb

/**
 * Valida saída detalhada de `tar -tvf` / `tar -tvzf` ou `unzip -Zl` bloqueando
 * symlinks (l), hardlinks (h), dispositivos (b/c), FIFOs (p), Zip Slip e Zip Bomb.
 * Opera em modo fail-closed: linhas de entrada não reconhecidas causam rejeição imediata.
 */
export function assertSafeVerboseArchiveListing(
  rawOutput: string,
  format: 'tar' | 'zip',
  opts?: { maxExtractedBytes?: number; maxEntries?: number },
): void {
  const maxBytes = opts?.maxExtractedBytes ?? MAX_ARCHIVE_EXTRACTED_BYTES;
  const maxEntries = opts?.maxEntries ?? 50_000;
  const maxGiBLabel = `${Math.round((maxBytes / (1024 * 1024 * 1024)) * 10) / 10} GiB`;
  const lines = rawOutput
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  const entryPaths: string[] = [];
  let totalUncompressedBytes = 0;

  for (const line of lines) {
    if (format === 'zip') {
      // Pula cabeçalhos/rodapés conhecidos do `unzip -Zl`
      if (
        line.startsWith('Archive:') ||
        line.startsWith('Zip file size:') ||
        /^\d+\s+files?,/.test(line.trim())
      ) {
        continue;
      }
      // Suporta tanto permissões POSIX (10 chars) quanto DOS/Windows (7 chars ex.: "-rw-a--")
      const m = line.match(
        /^([dlcbps-][rwxstSTah-]{6,9})\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+\S+\s+(.+)$/,
      );
      if (!m) {
        throw new ValidationError(
          `Entrada ZIP com formato não reconhecido bloqueada por segurança: ${line.slice(0, 120)}`,
        );
      }
      const mode = m[1] ?? '';
      const entryBytes = Number.parseInt(m[2] ?? '0', 10) || 0;
      const filePath = (m[3] ?? '').trim();
      const fileType = mode[0];
      if (fileType && fileType !== '-' && fileType !== 'd') {
        throw new PathDeniedError(
          `Entrada não permitida no arquivo ZIP (tipo "${fileType}" / symlink ou especial): ${filePath}`,
        );
      }
      totalUncompressedBytes += entryBytes;
      if (totalUncompressedBytes > maxBytes) {
        throw new ValidationError(
          `Arquivo compactado excede o limite de segurança de ${maxGiBLabel} descomprimidos (anti-Zip Bomb).`,
        );
      }
      entryPaths.push(filePath);
    } else {
      // Formato `tar -tvf`: "drwxr-xr-x user/group 1234 2026-01-01 00:00 path" (inclui sufixo ACL '+' ou '.')
      const fileType = line[0];
      if (fileType && ['l', 'h', 'b', 'c', 'p'].includes(fileType)) {
        throw new PathDeniedError(
          `Entrada bloqueada no arquivo TAR (symlink/hardlink/dispositivo não permitido): ${line.slice(0, 140)}`,
        );
      }
      const m = line.match(
        /^[d-][rwxstST-]{9}[+.]?\s+\S+\s+(\d+)\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?\s+(.+)$/,
      );
      if (!m || !m[2]) {
        throw new ValidationError(
          `Entrada TAR com formato não reconhecido bloqueada por segurança: ${line.slice(0, 120)}`,
        );
      }
      totalUncompressedBytes += Number.parseInt(m[1] ?? '0', 10) || 0;
      if (totalUncompressedBytes > maxBytes) {
        throw new ValidationError(
          `Arquivo TAR excede o limite de segurança de ${maxGiBLabel} descomprimidos (anti-Zip Bomb).`,
        );
      }
      entryPaths.push(m[2].trim());
    }
  }

  assertSafeArchiveEntries(entryPaths, maxEntries);
}

export function sanitizeUploadFileName(rawName: string): string {
  const base = path.basename(rawName.replace(/\\/g, '/')).trim();
  if (!base || base === '.' || base === '..' || base.includes('\0') || /[\r\n]/.test(base)) {
    throw new ValidationError(`Nome de arquivo de upload inválido: ${rawName}`);
  }
  if (!SAFE_SINGLE_FILENAME_RE.test(base)) {
    const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 255);
    if (!cleaned || cleaned === '.' || cleaned === '..') {
      throw new ValidationError('Nome de arquivo não permitido.');
    }
    return cleaned;
  }
  return base;
}

export function assertSafeBackupFileName(fileName: string): string {
  const base = path.basename(fileName.replace(/\\/g, '/')).trim();
  if (base !== fileName.trim() || !SAFE_BACKUP_NAME_RE.test(base)) {
    throw new ValidationError(
      `Nome de backup inválido ("${fileName}"). Esperado arquivo .tar.gz ou .tgz sem diretórios.`,
    );
  }
  return base;
}

export function assertSafeModFileName(fileName: string): string {
  const base = path.basename(fileName.replace(/\\/g, '/')).trim();
  if (base !== fileName.trim() || !SAFE_MOD_NAME_RE.test(base)) {
    throw new ValidationError(`Nome de mod inválido ("${fileName}"). Apenas arquivos .jar são aceitos.`);
  }
  return base;
}

/**
 * Sanitiza um comando RCON para evitar injeção de quebras de linha, caracteres de controle ou NUL.
 * O comando é passado como argv direto ao rcon-cli (zero shell).
 */
export function assertSafeRconCommand(command: string): string {
  const trimmed = command.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.length > 300) {
    throw new ValidationError('Comando RCON deve ter entre 1 e 300 caracteres.');
  }
  if (trimmed.startsWith('-')) {
    throw new ValidationError('Comando RCON não pode iniciar com hífen ("-").');
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new ValidationError('Comando RCON contém caracteres de controle proibidos.');
  }
  return trimmed;
}

export function buildContentDisposition(fileName: string): string {
  const asciiFallback = fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'download';
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export function parsePropertiesFile(raw: string): Array<{ key: string; value: string }> {
  const entries: Array<{ key: string; value: string }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const value = line.slice(eqIdx + 1);
    if (key) entries.push({ key, value });
  }
  return entries;
}

/**
 * Atualiza server.properties preservando comentários e ordem original das chaves existentes.
 */
export function serializePropertiesFile(
  originalRaw: string,
  entries: ReadonlyArray<{ key: string; value: string }>,
): string {
  const map = new Map<string, string>();
  for (const item of entries) {
    const k = item.key.trim();
    if (!k || /[\r\n=]/.test(k) || /[\r\n]/.test(item.value)) {
      throw new ValidationError(`Propriedade inválida em server.properties: ${item.key}`);
    }
    map.set(k, item.value);
  }

  const emitted = new Set<string>();
  const lines = originalRaw ? originalRaw.split(/\r?\n/) : [];
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      out.push(line);
      continue;
    }
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) {
      out.push(line);
      continue;
    }
    const key = line.slice(0, eqIdx).trim();
    if (map.has(key)) {
      out.push(`${key}=${map.get(key) ?? ''}`);
      emitted.add(key);
    }
  }

  for (const [k, v] of map.entries()) {
    if (!emitted.has(k)) {
      out.push(`${k}=${v}`);
    }
  }

  return `${out.join('\n').replace(/\n+$/, '')}\n`;
}
