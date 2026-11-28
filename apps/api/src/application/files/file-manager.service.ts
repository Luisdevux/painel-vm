import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import type {
  FileEntry,
  FileListResponse,
  FileReadResponse,
  FileSearchMatch,
  FileSearchResponse,
} from '@vmcontrol/shared';
import { NotFoundError, PathDeniedError, ValidationError } from '../../domain/errors/app-error.js';
import {
  assertSafeArchiveEntries,
  sanitizeUploadFileName,
} from '../../domain/policies/file-archive-policy.js';
import { PathPolicy } from '../../domain/policies/path-policy.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

const MAX_TEXT_READ_BYTES = 2 * 1024 * 1024; // 2 MiB preview/edit limit
const MAX_SEARCH_FILE_BYTES = 1 * 1024 * 1024;
const MAX_SEARCH_MATCHES = 200;
const MAX_SEARCH_DEPTH = 8;
const SKIP_SEARCH_DIRS = new Set(['node_modules', '.git', 'dist', '.cache', '__pycache__']);

function toClientPath(resolvedAbs: string, baseDir: string, rootMode: boolean): string {
  if (rootMode) {
    return resolvedAbs.replace(/\\/g, '/');
  }
  const realBase = fs.existsSync(baseDir) ? fs.realpathSync(baseDir) : path.resolve(baseDir);
  const rel = path.relative(realBase, resolvedAbs).replace(/\\/g, '/');
  return rel ? `/${rel}` : '/';
}

function isLikelyBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export class FileManagerService {
  constructor(
    private readonly baseDir: string,
    private readonly runner: CommandRunner,
  ) {}

  getBaseDir(): string {
    return this.baseDir;
  }

  resolvePath(requestedPath: string, rootMode: boolean, sudoActive: boolean, allowMissingLeaf = false): string {
    return PathPolicy.resolveSafePath({
      baseDir: this.baseDir,
      requestedPath,
      rootMode,
      sudoActive,
      allowMissingLeaf,
    });
  }

  async listDirectory(
    requestedPath: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<FileListResponse> {
    const resolved = this.resolvePath(requestedPath || '/', rootMode, sudoActive, false);
    if (!fs.existsSync(resolved)) {
      throw new NotFoundError(`Diretório não encontrado: ${requestedPath}`);
    }

    const stat = await fsp.stat(resolved);
    if (!stat.isDirectory()) {
      throw new ValidationError('O caminho informado não é um diretório.');
    }

    const dirents = await fsp.readdir(resolved, { withFileTypes: true });
    const entries: FileEntry[] = [];

    for (const d of dirents) {
      const fullPath = path.join(resolved, d.name);
      try {
        const lstat = await fsp.lstat(fullPath);
        const isSymlink = lstat.isSymbolicLink();
        let effectiveStat = lstat;
        if (isSymlink) {
          try {
            effectiveStat = await fsp.stat(fullPath);
          } catch {
            // Symlink quebrado: usa lstat
          }
        }
        const isDirectory = effectiveStat.isDirectory();
        const ext = isDirectory ? null : path.extname(d.name).slice(1).toLowerCase() || null;

        entries.push({
          name: d.name,
          path: toClientPath(fullPath, this.baseDir, rootMode),
          isDirectory,
          isSymlink,
          sizeBytes: isDirectory ? 0 : effectiveStat.size,
          modeOctal: (effectiveStat.mode & 0o7777).toString(8).padStart(4, '0'),
          modifiedAt: effectiveStat.mtime.toISOString(),
          extension: ext,
        });
      } catch {
        // Ignora arquivos sem permissão de stat no modo root (/proc etc.)
      }
    }

    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
    });

    const currentClientPath = toClientPath(resolved, this.baseDir, rootMode);
    let parentPath: string | null = null;
    if (currentClientPath !== '/') {
      const parentAbs = path.dirname(resolved);
      if (parentAbs !== resolved) {
        parentPath = toClientPath(parentAbs, this.baseDir, rootMode);
      }
    }

    return {
      baseDir: this.baseDir,
      currentPath: currentClientPath,
      rootMode,
      parentPath,
      entries,
    };
  }

  async readFile(
    requestedPath: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<FileReadResponse> {
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, false);
    if (!fs.existsSync(resolved)) {
      throw new NotFoundError(`Arquivo não encontrado: ${requestedPath}`);
    }

    const stat = await fsp.stat(resolved);
    if (stat.isDirectory()) {
      throw new ValidationError('Não é possível abrir um diretório no editor de texto.');
    }

    const bytesToRead = Math.min(stat.size, MAX_TEXT_READ_BYTES);
    const fd = await fsp.open(resolved, 'r');
    try {
      const buffer = Buffer.alloc(bytesToRead);
      if (bytesToRead > 0) {
        await fd.read(buffer, 0, bytesToRead, 0);
      }
      const binary = isLikelyBinary(buffer);
      return {
        path: toClientPath(resolved, this.baseDir, rootMode),
        name: path.basename(resolved),
        sizeBytes: stat.size,
        isBinary: binary,
        truncated: stat.size > MAX_TEXT_READ_BYTES,
        content: binary ? '' : buffer.toString('utf8'),
        modifiedAt: stat.mtime.toISOString(),
      };
    } finally {
      await fd.close();
    }
  }

  async writeFile(
    requestedPath: string,
    content: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ path: string; sizeBytes: number }> {
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, true);
    const parentDir = path.dirname(resolved);
    if (!fs.existsSync(parentDir)) {
      throw new NotFoundError('Diretório pai não encontrado.');
    }

    // Escrita atômica via arquivo temporário no mesmo diretório quando possível
    const tmpPath = path.join(parentDir, `.vmcontrol-tmp-${process.pid}-${Date.now()}`);
    try {
      await fsp.writeFile(tmpPath, content, 'utf8');
      await fsp.rename(tmpPath, resolved);
    } catch (err) {
      await fsp.unlink(tmpPath).catch(() => undefined);
      // Fallback direto caso rename falhe por permissão em diretório
      await fsp.writeFile(resolved, content, 'utf8').catch(() => {
        throw err;
      });
    }

    const stat = await fsp.stat(resolved);
    return {
      path: toClientPath(resolved, this.baseDir, rootMode),
      sizeBytes: stat.size,
    };
  }

  async createDirectory(
    requestedPath: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ path: string }> {
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, true);
    await fsp.mkdir(resolved, { recursive: true });
    return { path: toClientPath(resolved, this.baseDir, rootMode) };
  }

  async renamePath(
    fromPath: string,
    toPath: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ fromPath: string; toPath: string }> {
    const resolvedFrom = this.resolvePath(fromPath, rootMode, sudoActive, false);
    const resolvedTo = this.resolvePath(toPath, rootMode, sudoActive, true);

    if (!fs.existsSync(resolvedFrom)) {
      throw new NotFoundError(`Origem não encontrada: ${fromPath}`);
    }
    PathPolicy.assertSafeDeleteTarget(resolvedFrom, rootMode ? undefined : this.baseDir);
    if (fs.existsSync(resolvedTo)) {
      throw new ValidationError('Já existe um arquivo ou pasta no caminho de destino.');
    }

    await fsp.rename(resolvedFrom, resolvedTo);
    return {
      fromPath: toClientPath(resolvedFrom, this.baseDir, rootMode),
      toPath: toClientPath(resolvedTo, this.baseDir, rootMode),
    };
  }

  async deletePath(
    requestedPath: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<void> {
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, false);
    if (!fs.existsSync(resolved)) {
      throw new NotFoundError(`Caminho não encontrado: ${requestedPath}`);
    }
    PathPolicy.assertSafeDeleteTarget(resolved, rootMode ? undefined : this.baseDir);
    await fsp.rm(resolved, { recursive: true, force: false });
  }

  async chmodPath(
    requestedPath: string,
    modeOctal: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ path: string; modeOctal: string }> {
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, false);
    if (!fs.existsSync(resolved)) {
      throw new NotFoundError(`Caminho não encontrado: ${requestedPath}`);
    }
    const modeNum = Number.parseInt(modeOctal, 8);
    if (!Number.isFinite(modeNum) || modeNum < 0 || modeNum > 0o7777) {
      throw new ValidationError(`Modo octal inválido: ${modeOctal}`);
    }
    await fsp.chmod(resolved, modeNum);
    return {
      path: toClientPath(resolved, this.baseDir, rootMode),
      modeOctal: modeNum.toString(8).padStart(4, '0'),
    };
  }

  async saveUploadedStream(
    targetDirPath: string,
    rawFileName: string,
    stream: Readable,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ path: string; name: string; sizeBytes: number }> {
    const safeName = sanitizeUploadFileName(rawFileName);
    const resolvedDir = this.resolvePath(targetDirPath || '/', rootMode, sudoActive, false);
    const dirStat = await fsp.stat(resolvedDir).catch(() => null);
    if (!dirStat || !dirStat.isDirectory()) {
      throw new NotFoundError('Diretório de destino para upload não encontrado.');
    }

    const joined = path.join(resolvedDir, safeName);
    const resolvedTarget = this.resolvePath(
      rootMode ? joined : path.relative(this.baseDir, joined),
      rootMode,
      sudoActive,
      true,
    );

    const writeStream = fs.createWriteStream(resolvedTarget, { flags: 'w' });
    try {
      await pipeline(stream, writeStream);
    } catch (err) {
      await fsp.unlink(resolvedTarget).catch(() => undefined);
      throw err;
    }

    const finalStat = await fsp.stat(resolvedTarget);
    return {
      path: toClientPath(resolvedTarget, this.baseDir, rootMode),
      name: safeName,
      sizeBytes: finalStat.size,
    };
  }

  async prepareDownload(
    requestedPath: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{
    isDirectory: boolean;
    fileName: string;
    contentType: string;
    sizeBytes?: number;
    stream: Readable;
  }> {
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, false);
    if (!fs.existsSync(resolved)) {
      throw new NotFoundError(`Arquivo ou pasta não encontrado: ${requestedPath}`);
    }

    const stat = await fsp.stat(resolved);
    if (!stat.isDirectory()) {
      return {
        isDirectory: false,
        fileName: path.basename(resolved),
        contentType: 'application/octet-stream',
        sizeBytes: stat.size,
        stream: fs.createReadStream(resolved),
      };
    }

    const archive = new ZipArchive({ zlib: { level: 6 } });
    const folderName = path.basename(resolved) || 'archive';
    // followSymlinks: false impede fuga de symlink no zip
    archive.directory(resolved, false);
    void archive.finalize();

    return {
      isDirectory: true,
      fileName: `${folderName}.zip`,
      contentType: 'application/zip',
      stream: archive,
    };
  }

  async extractArchive(
    archivePath: string,
    destinationPath: string | undefined,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ extractedTo: string; entriesCount: number }> {
    const resolvedArchive = this.resolvePath(archivePath, rootMode, sudoActive, false);
    if (!fs.existsSync(resolvedArchive)) {
      throw new NotFoundError(`Arquivo compactado não encontrado: ${archivePath}`);
    }

    const lower = resolvedArchive.toLowerCase();
    const isTarGz = lower.endsWith('.tar.gz') || lower.endsWith('.tgz');
    const isTar = lower.endsWith('.tar');
    const isZip = lower.endsWith('.zip');
    if (!isTarGz && !isTar && !isZip) {
      throw new ValidationError('Formato não suportado. Use .tar.gz, .tgz, .tar ou .zip.');
    }

    const destRequested = destinationPath?.trim()
      ? destinationPath
      : toClientPath(path.dirname(resolvedArchive), this.baseDir, rootMode);
    const resolvedDest = this.resolvePath(destRequested, rootMode, sudoActive, true);
    await fsp.mkdir(resolvedDest, { recursive: true });

    // OWASP CWE-22 (Zip Slip): inspeciona TODAS as entradas antes de extrair
    let entries: string[];
    if (isZip) {
      const listRes = await this.runner.run('unzip', ['-Z1', resolvedArchive], { timeoutMs: 30_000 });
      entries = listRes.stdout.split(/\r?\n/).filter(Boolean);
      assertSafeArchiveEntries(entries);

      await this.runner.run('unzip', ['-o', resolvedArchive, '-d', resolvedDest], {
        timeoutMs: 120_000,
      });
    } else {
      const listArgs = isTarGz ? ['-tzf', resolvedArchive] : ['-tf', resolvedArchive];
      const listRes = await this.runner.run('tar', listArgs, { timeoutMs: 30_000 });
      entries = listRes.stdout.split(/\r?\n/).filter(Boolean);
      assertSafeArchiveEntries(entries);

      const extractArgs = isTarGz
        ? ['-xzf', resolvedArchive, '-C', resolvedDest]
        : ['-xf', resolvedArchive, '-C', resolvedDest];
      await this.runner.run('tar', extractArgs, { timeoutMs: 120_000 });
    }

    return {
      extractedTo: toClientPath(resolvedDest, this.baseDir, rootMode),
      entriesCount: entries.length,
    };
  }

  async searchFiles(
    requestedPath: string,
    query: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<FileSearchResponse> {
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2 || cleanQuery.length > 120) {
      throw new ValidationError('A busca deve ter entre 2 e 120 caracteres.');
    }

    const resolvedRoot = this.resolvePath(requestedPath || '/', rootMode, sudoActive, false);
    if (!fs.existsSync(resolvedRoot)) {
      throw new NotFoundError('Diretório base para busca não encontrado.');
    }

    const needle = cleanQuery.toLowerCase();
    const matches: FileSearchMatch[] = [];
    let truncated = false;

    const walk = async (dir: string, depth: number) => {
      if (depth > MAX_SEARCH_DEPTH || truncated) return;
      let dirents: fs.Dirent[];
      try {
        dirents = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const d of dirents) {
        if (truncated) return;
        if (d.isSymbolicLink()) continue; // Não segue symlinks na busca recursiva
        const full = path.join(dir, d.name);

        if (d.isDirectory()) {
          if (SKIP_SEARCH_DIRS.has(d.name)) continue;
          await walk(full, depth + 1);
          continue;
        }

        if (!d.isFile()) continue;
        try {
          const st = await fsp.stat(full);
          if (st.size === 0 || st.size > MAX_SEARCH_FILE_BYTES) continue;
          const buf = await fsp.readFile(full);
          if (isLikelyBinary(buf)) continue;

          const lines = buf.toString('utf8').split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const lineText = lines[i] ?? '';
            if (lineText.toLowerCase().includes(needle)) {
              matches.push({
                path: toClientPath(full, this.baseDir, rootMode),
                line: i + 1,
                preview: lineText.trim().slice(0, 200),
              });
              if (matches.length >= MAX_SEARCH_MATCHES) {
                truncated = true;
                return;
              }
            }
          }
        } catch (err) {
          if (err instanceof PathDeniedError) throw err;
        }
      }
    };

    await walk(resolvedRoot, 0);

    return {
      query: cleanQuery,
      rootPath: toClientPath(resolvedRoot, this.baseDir, rootMode),
      matches,
      truncated,
    };
  }
}
