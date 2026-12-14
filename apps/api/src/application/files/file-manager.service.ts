import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import type {
  FileBatchBody,
  FileEntry,
  FileListResponse,
  FileReadResponse,
  FileSearchMatch,
  FileSearchResponse,
} from '@vmcontrol/shared';
import {
  AppError,
  NotFoundError,
  PathDeniedError,
  SudoRequiredError,
  ValidationError,
} from '../../domain/errors/app-error.js';
import {
  assertSafeVerboseArchiveListing,
  sanitizeUploadFileName,
} from '../../domain/policies/file-archive-policy.js';
import { PathPolicy } from '../../domain/policies/path-policy.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

const MAX_TEXT_READ_BYTES = 2 * 1024 * 1024; // 2 MiB preview/edit limit
const MAX_SEARCH_FILE_BYTES = 1 * 1024 * 1024;
const MAX_SEARCH_MATCHES = 200;
const MAX_SEARCH_FILES = 3000;
const MAX_SEARCH_DURATION_MS = 10_000;
const MAX_SEARCH_DEPTH = 8;
const SKIP_SEARCH_DIRS = new Set(['node_modules', '.git', 'dist', '.cache', '__pycache__']);
const SKIP_ROOT_ABS_DIRS = new Set(['/proc', '/sys', '/dev', '/run', '/snap']);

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
    private readonly protectedPanelDir?: string,
  ) {}

  getBaseDir(): string {
    return this.baseDir;
  }

  resolvePath(
    requestedPath: string,
    rootMode: boolean,
    sudoActive: boolean,
    allowMissingLeaf = false,
    followLeafSymlink = true,
  ): string {
    const resolved = PathPolicy.resolveSafePath({
      baseDir: this.baseDir,
      requestedPath,
      rootMode,
      sudoActive,
      allowMissingLeaf,
      followLeafSymlink,
    });
    // OWASP A01: impede leitura/escrita de arquivos internos do próprio painel (.env, .local-security.json) sem PIN Sudo
    if (
      !sudoActive &&
      this.protectedPanelDir &&
      PathPolicy.isInsideDirectory(resolved, this.protectedPanelDir)
    ) {
      throw new SudoRequiredError('Acesso aos arquivos internos do painel exige desbloqueio via PIN.');
    }
    return resolved;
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

    // Lê em chunks até MAX_TEXT_READ_BYTES + 1 para suportar arquivos virtuais (/proc, /sys com stat.size=0) e leituras parciais
    const fd = await fsp.open(resolved, 'r');
    try {
      const chunks: Buffer[] = [];
      let totalRead = 0;
      const maxProbe = MAX_TEXT_READ_BYTES + 1;
      const scratch = Buffer.allocUnsafe(64 * 1024);

      while (totalRead < maxProbe) {
        const want = Math.min(scratch.length, maxProbe - totalRead);
        const { bytesRead } = await fd.read(scratch, 0, want, null);
        if (bytesRead === 0) break;
        chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
        totalRead += bytesRead;
      }

      const truncated = totalRead > MAX_TEXT_READ_BYTES || stat.size > MAX_TEXT_READ_BYTES;
      const fullBuf = Buffer.concat(chunks, totalRead);
      const buffer = fullBuf.length > MAX_TEXT_READ_BYTES ? fullBuf.subarray(0, MAX_TEXT_READ_BYTES) : fullBuf;
      const binary = isLikelyBinary(buffer);
      return {
        path: toClientPath(resolved, this.baseDir, rootMode),
        name: path.basename(resolved),
        sizeBytes: Math.max(stat.size, buffer.length),
        isBinary: binary,
        truncated,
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

    const existingMode = await fsp
      .stat(resolved)
      .then((s) => s.mode & 0o7777)
      .catch(() => null);

    // Escrita atômica via arquivo temporário no mesmo diretório preservando permissões originais
    const tmpPath = path.join(parentDir, `.vmcontrol-tmp-${crypto.randomUUID()}`);
    try {
      await fsp.writeFile(tmpPath, content, 'utf8');
      if (existingMode !== null) {
        await fsp.chmod(tmpPath, existingMode).catch(() => undefined);
      }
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
    const resolvedFrom = this.resolvePath(fromPath, rootMode, sudoActive, false, false);
    const resolvedTo = this.resolvePath(toPath, rootMode, sudoActive, true, false);

    const fromExists = await fsp
      .lstat(resolvedFrom)
      .then(() => true)
      .catch(() => false);
    if (!fromExists) {
      throw new NotFoundError(`Origem não encontrada: ${fromPath}`);
    }
    PathPolicy.assertSafeDeleteTarget(resolvedFrom, rootMode ? undefined : this.baseDir);
    const toExists = await fsp
      .lstat(resolvedTo)
      .then(() => true)
      .catch(() => false);
    if (toExists) {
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
    // followLeafSymlink=false garante que excluir um symlink remova apenas o link (e permite remover symlinks quebrados)
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, false, false);
    const exists = await fsp
      .lstat(resolved)
      .then(() => true)
      .catch(() => false);
    if (!exists) {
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
    stream: Readable & { truncated?: boolean },
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ path: string; name: string; sizeBytes: number }> {
    let tmpPath: string | null = null;
    try {
      const safeName = sanitizeUploadFileName(rawFileName);
      const resolvedDir = this.resolvePath(targetDirPath || '/', rootMode, sudoActive, false);
      const dirStat = await fsp.stat(resolvedDir).catch(() => null);
      if (!dirStat || !dirStat.isDirectory()) {
        throw new NotFoundError('Diretório de destino para upload não encontrado.');
      }

      const realBase = fs.existsSync(this.baseDir)
        ? fs.realpathSync(this.baseDir)
        : path.resolve(this.baseDir);
      const joined = path.join(resolvedDir, safeName);
      const resolvedTarget = this.resolvePath(
        rootMode ? joined : path.relative(realBase, joined),
        rootMode,
        sudoActive,
        true,
      );

      // Grava em arquivo temporário e só substitui o destino após validar conclusão sem truncamento
      tmpPath = path.join(resolvedDir, `.vmcontrol-upload-${crypto.randomUUID()}`);
      const writeStream = fs.createWriteStream(tmpPath, { flags: 'w' });
      await pipeline(stream, writeStream);

      if (stream.truncated) {
        throw new AppError(
          413,
          'PAYLOAD_TOO_LARGE',
          'Arquivo excede o limite máximo de upload (512 MiB).',
        );
      }

      await fsp.rename(tmpPath, resolvedTarget);
      tmpPath = null;

      const finalStat = await fsp.stat(resolvedTarget);
      return {
        path: toClientPath(resolvedTarget, this.baseDir, rootMode),
        name: safeName,
        sizeBytes: finalStat.size,
      };
    } catch (err) {
      if (tmpPath) {
        await fsp.unlink(tmpPath).catch(() => undefined);
      }
      // Garante que o stream multipart não trave a conexão HTTP em caso de erro pré-pipeline
      stream.resume();
      throw err;
    }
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
    // Filtra symlinks e o diretório protegido do painel (.env / security.json) quando sem PIN
    archive.directory(resolved, false, (entry) => {
      if (entry.type === 'symlink' || entry.stats?.isSymbolicLink()) return false;
      if (!sudoActive && this.protectedPanelDir) {
        const entryAbs = path.resolve(resolved, entry.name);
        if (PathPolicy.isInsideDirectory(entryAbs, this.protectedPanelDir)) return false;
      }
      return entry;
    });
    archive.on('error', () => {
      // Evita crash por Unhandled 'error' event e garante encerramento do stream HTTP em erro de leitura
      if (!archive.destroyed) archive.destroy();
    });
    void archive.finalize().catch(() => undefined);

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

    // OWASP CWE-22 (Zip Slip + symlinks/hardlinks): inspeciona listagem verbosa antes de extrair
    let entriesCount: number;
    if (isZip) {
      const listRes = await this.runner.run('unzip', ['-Zl', resolvedArchive], { timeoutMs: 30_000 });
      assertSafeVerboseArchiveListing(listRes.stdout, 'zip');
      const namesRes = await this.runner.run('unzip', ['-Z1', resolvedArchive], { timeoutMs: 30_000 });
      entriesCount = namesRes.stdout.split(/\r?\n/).filter(Boolean).length;

      await this.runner.run('unzip', ['-o', resolvedArchive, '-d', resolvedDest], {
        timeoutMs: 120_000,
      });
    } else {
      const listArgs = isTarGz ? ['-tvzf', resolvedArchive] : ['-tvf', resolvedArchive];
      const listRes = await this.runner.run('tar', listArgs, { timeoutMs: 30_000 });
      assertSafeVerboseArchiveListing(listRes.stdout, 'tar');
      entriesCount = listRes.stdout.split(/\r?\n/).filter(Boolean).length;

      const extractArgs = isTarGz
        ? ['--no-same-owner', '--no-same-permissions', '-xzf', resolvedArchive, '-C', resolvedDest]
        : ['--no-same-owner', '--no-same-permissions', '-xf', resolvedArchive, '-C', resolvedDest];
      await this.runner.run('tar', extractArgs, { timeoutMs: 120_000 });
    }

    return {
      extractedTo: toClientPath(resolvedDest, this.baseDir, rootMode),
      entriesCount,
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
    let scannedFiles = 0;
    const deadlineMs = Date.now() + MAX_SEARCH_DURATION_MS;

    const walk = async (dir: string, depth: number) => {
      if (depth > MAX_SEARCH_DEPTH || truncated) return;
      if (Date.now() > deadlineMs) {
        truncated = true;
        return;
      }
      if (rootMode && SKIP_ROOT_ABS_DIRS.has(dir.replace(/\\/g, '/'))) return;
      let dirents: fs.Dirent[];
      try {
        dirents = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const d of dirents) {
        if (truncated) return;
        if (Date.now() > deadlineMs) {
          truncated = true;
          return;
        }
        if (d.isSymbolicLink()) continue; // Não segue symlinks na busca recursiva
        const full = path.join(dir, d.name);

        if (
          !sudoActive &&
          this.protectedPanelDir &&
          PathPolicy.isInsideDirectory(full, this.protectedPanelDir)
        ) {
          continue;
        }

        if (d.isDirectory()) {
          if (SKIP_SEARCH_DIRS.has(d.name)) continue;
          if (rootMode && SKIP_ROOT_ABS_DIRS.has(full.replace(/\\/g, '/'))) continue;
          await walk(full, depth + 1);
          continue;
        }

        if (!d.isFile()) continue;
        scannedFiles += 1;
        if (scannedFiles > MAX_SEARCH_FILES) {
          truncated = true;
          return;
        }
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

  async preparePreview(
    requestedPath: string,
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{
    fileName: string;
    contentType: string;
    sizeBytes: number;
    isSvg: boolean;
    stream: Readable;
  }> {
    const resolved = this.resolvePath(requestedPath, rootMode, sudoActive, false);
    if (!fs.existsSync(resolved)) {
      throw new NotFoundError(`Arquivo não encontrado: ${requestedPath}`);
    }
    const stat = await fsp.stat(resolved);
    if (stat.isDirectory()) {
      throw new ValidationError('Preview inline não suportado para diretórios.');
    }
    if (stat.size > 25 * 1024 * 1024) {
      throw new ValidationError('Arquivo excede 25 MiB para preview inline. Use Download.');
    }

    const ext = path.extname(resolved).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.pdf': 'application/pdf',
    };
    const contentType = mimeMap[ext];
    if (!contentType) {
      throw new ValidationError(`Formato "${ext}" não suportado para preview de mídia.`);
    }

    return {
      fileName: path.basename(resolved),
      contentType,
      sizeBytes: stat.size,
      isSvg: ext === '.svg',
      stream: fs.createReadStream(resolved),
    };
  }

  async batchAction(
    body: FileBatchBody,
    sudoActive: boolean,
  ): Promise<{ action: string; processed: number; errors: string[] }> {
    const errors: string[] = [];
    let processed = 0;

    if (body.action === 'delete') {
      for (const p of body.paths) {
        try {
          await this.deletePath(p, body.rootMode, sudoActive);
          processed += 1;
        } catch (err) {
          errors.push(`${p}: ${err instanceof Error ? err.message : 'erro'}`);
        }
      }
      return { action: 'delete', processed, errors };
    }

    if (!body.destinationDir?.trim()) {
      throw new ValidationError('Informe o diretório de destino para copiar ou mover em lote.');
    }
    const resolvedDestDir = this.resolvePath(body.destinationDir, body.rootMode, sudoActive, false);
    if (!fs.existsSync(resolvedDestDir) || !(await fsp.stat(resolvedDestDir)).isDirectory()) {
      throw new ValidationError('Diretório de destino não existe.');
    }

    for (const p of body.paths) {
      try {
        const src = this.resolvePath(p, body.rootMode, sudoActive, false, false);
        const dest = this.resolvePath(
          path.posix.join(body.destinationDir.replace(/\\/g, '/'), path.basename(src)),
          body.rootMode,
          sudoActive,
          true,
          false,
        );
        if (src === dest) continue;
        if (body.action === 'move') {
          PathPolicy.assertSafeDeleteTarget(src, body.rootMode ? undefined : this.baseDir);
          if (fs.existsSync(dest)) {
            throw new ValidationError(`Destino já existe: ${path.basename(dest)}`);
          }
          await fsp.rename(src, dest);
        } else {
          await fsp.cp(src, dest, { recursive: true, force: false, errorOnExist: true });
        }
        processed += 1;
      } catch (err) {
        errors.push(`${p}: ${err instanceof Error ? err.message : 'erro'}`);
      }
    }

    return { action: body.action, processed, errors };
  }

  async prepareBatchZip(
    paths: string[],
    rootMode: boolean,
    sudoActive: boolean,
  ): Promise<{ fileName: string; stream: Readable }> {
    const resolvedList: Array<{ abs: string; name: string; isDir: boolean }> = [];
    const usedNames = new Set<string>();
    const uniqueName = (rawName: string): string => {
      if (!usedNames.has(rawName)) {
        usedNames.add(rawName);
        return rawName;
      }
      const ext = path.extname(rawName);
      const stem = ext ? rawName.slice(0, -ext.length) : rawName;
      let n = 2;
      while (usedNames.has(`${stem} (${n})${ext}`)) n += 1;
      const finalName = `${stem} (${n})${ext}`;
      usedNames.add(finalName);
      return finalName;
    };

    for (const p of paths) {
      const abs = this.resolvePath(p, rootMode, sudoActive, false);
      if (!fs.existsSync(abs)) continue;
      const st = await fsp.lstat(abs);
      if (st.isSymbolicLink()) continue;
      resolvedList.push({ abs, name: uniqueName(path.basename(abs)), isDir: st.isDirectory() });
    }
    if (resolvedList.length === 0) {
      throw new NotFoundError('Nenhum arquivo válido encontrado para compactação.');
    }

    const archive = new ZipArchive({ zlib: { level: 6 } });
    for (const item of resolvedList) {
      if (item.isDir) {
        archive.directory(item.abs, item.name, (entry) => {
          if (entry.type === 'symlink' || entry.stats?.isSymbolicLink()) return false;
          if (!sudoActive && this.protectedPanelDir) {
            const entryAbs = path.resolve(item.abs, entry.name);
            if (PathPolicy.isInsideDirectory(entryAbs, this.protectedPanelDir)) return false;
          }
          return entry;
        });
      } else {
        archive.file(item.abs, { name: item.name });
      }
    }
    archive.on('error', () => {
      if (!archive.destroyed) archive.destroy();
    });
    void archive.finalize().catch(() => {
      if (!archive.destroyed) archive.destroy();
    });

    return {
      fileName: `selecao-${resolvedList.length}-itens.zip`,
      stream: archive,
    };
  }
}
