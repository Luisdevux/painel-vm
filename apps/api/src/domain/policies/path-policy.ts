import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PathDeniedError, SudoRequiredError } from '../errors/app-error.js';

const ACTIVE_HOME_DIR = os.homedir() ? path.resolve(os.homedir()) : null;

const PROTECTED_SYSTEM_DELETE_TARGETS = new Set([
  '/',
  '/bin',
  '/boot',
  '/dev',
  '/etc',
  '/home',
  '/home/ubuntu',
  ...(ACTIVE_HOME_DIR ? [ACTIVE_HOME_DIR] : []),
  '/lib',
  '/lib64',
  '/proc',
  '/root',
  '/run',
  '/sbin',
  '/srv',
  '/sys',
  '/tmp',
  '/usr',
  '/var',
]);

export interface ResolvePathOptions {
  baseDir: string;
  requestedPath: string;
  rootMode?: boolean;
  sudoActive?: boolean;
  allowMissingLeaf?: boolean;
  /**
   * Quando false (ex.: delete/rename de symlinks), resolve realpath apenas do diretório pai
   * sem seguir o symlink folha, evitando operar sobre o alvo em vez do link e permitindo apagar symlinks quebrados.
   */
  followLeafSymlink?: boolean;
}

/**
 * Resolve o realpath de um caminho mesmo que o arquivo/pasta folha ainda não exista,
 * subindo até o ancestral existente mais próximo e resolvendo symlinks quebrados (dangling)
 * via lstat/readlink para impedir fuga via symlinks cujo alvo ainda não existe.
 */
function resolveRealPathAllowingMissingLeaf(target: string, depth = 0): string {
  if (depth > 20) {
    throw new PathDeniedError('Profundidade excessiva de links simbólicos detectada.');
  }
  const normalized = path.resolve(target);
  const missingSegments: string[] = [];
  let cursor = normalized;

  while (true) {
    if (fs.existsSync(cursor)) {
      const realExisting = fs.realpathSync(cursor);
      return missingSegments.length > 0 ? path.join(realExisting, ...missingSegments) : realExisting;
    }

    // Verifica se `cursor` é um symlink quebrado (dangling symlink): existsSync retorna false, mas lstatSync funciona
    try {
      const lst = fs.lstatSync(cursor);
      if (lst.isSymbolicLink()) {
        const linkTarget = fs.readlinkSync(cursor);
        const resolvedTarget = path.resolve(path.dirname(cursor), linkTarget);
        const resolvedBase = resolveRealPathAllowingMissingLeaf(resolvedTarget, depth + 1);
        return missingSegments.length > 0
          ? path.join(resolvedBase, ...missingSegments)
          : resolvedBase;
      }
    } catch {
      // Caminho realmente não existe neste nível
    }

    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return normalized;
    }
    missingSegments.unshift(path.basename(cursor));
    cursor = parent;
  }
}

function isInsideOrEqual(candidate: string, base: string): boolean {
  const rel = path.relative(base, candidate);
  return (
    rel === '' ||
    (rel !== '..' &&
      !rel.startsWith(`..${path.sep}`) &&
      !rel.startsWith('../') &&
      !path.isAbsolute(rel))
  );
}

export class PathPolicy {
  static isInsideDirectory(candidatePath: string, directoryPath: string): boolean {
    const realDir = fs.existsSync(directoryPath)
      ? fs.realpathSync(directoryPath)
      : path.resolve(directoryPath);
    const realCandidate = fs.existsSync(candidatePath)
      ? fs.realpathSync(candidatePath)
      : path.resolve(candidatePath);
    return isInsideOrEqual(realCandidate, realDir);
  }

  static resolveSafePath(options: ResolvePathOptions): string {
    const {
      baseDir,
      requestedPath,
      rootMode = false,
      sudoActive = false,
      allowMissingLeaf = false,
      followLeafSymlink = true,
    } = options;

    if (requestedPath.includes('\0') || baseDir.includes('\0')) {
      throw new PathDeniedError('Caminho inválido contendo byte nulo.');
    }

    if (rootMode) {
      if (!sudoActive) {
        throw new SudoRequiredError('O modo Raiz (/) exige desbloqueio via PIN.');
      }
      const normalizedRoot = path.resolve('/', requestedPath);
      if (!followLeafSymlink) {
        const parent = path.dirname(normalizedRoot);
        if (parent === normalizedRoot) return normalizedRoot;
        const realParent = resolveRealPathAllowingMissingLeaf(parent);
        return path.join(realParent, path.basename(normalizedRoot));
      }
      if (allowMissingLeaf) {
        return resolveRealPathAllowingMissingLeaf(normalizedRoot);
      }
      return fs.existsSync(normalizedRoot) ? fs.realpathSync(normalizedRoot) : normalizedRoot;
    }

    const resolvedBase = fs.existsSync(baseDir) ? fs.realpathSync(baseDir) : path.resolve(baseDir);

    // Strip leading slashes so requestedPath is always relative to baseDir in scoped mode
    const cleanRel = requestedPath.replace(/^[/\\]+/, '');
    const joined = path.resolve(resolvedBase, cleanRel);

    if (!isInsideOrEqual(joined, resolvedBase)) {
      throw new PathDeniedError('Acesso negado: tentativa de navegação fora do diretório permitido.');
    }

    let finalReal: string;
    if (!followLeafSymlink) {
      if (path.resolve(joined) === path.resolve(resolvedBase)) {
        finalReal = resolvedBase;
      } else {
        const realParent = resolveRealPathAllowingMissingLeaf(path.dirname(joined));
        finalReal = path.join(realParent, path.basename(joined));
      }
    } else {
      finalReal = allowMissingLeaf
        ? resolveRealPathAllowingMissingLeaf(joined)
        : fs.existsSync(joined)
          ? fs.realpathSync(joined)
          : resolveRealPathAllowingMissingLeaf(joined);
    }

    if (!isInsideOrEqual(finalReal, resolvedBase)) {
      throw new PathDeniedError('Acesso negado: link simbólico aponta para fora do diretório permitido.');
    }

    return finalReal;
  }

  static assertSafeDeleteTarget(resolvedPath: string, scopedBaseDir?: string): void {
    const posixNormalized = resolvedPath.replace(/\\/g, '/').replace(/\/+$/, '') || '/';
    if (PROTECTED_SYSTEM_DELETE_TARGETS.has(posixNormalized)) {
      throw new PathDeniedError(`Exclusão bloqueada por segurança no caminho crítico: ${posixNormalized}`);
    }

    if (scopedBaseDir) {
      const realBase = fs.existsSync(scopedBaseDir)
        ? fs.realpathSync(scopedBaseDir)
        : path.resolve(scopedBaseDir);
      if (path.resolve(resolvedPath) === path.resolve(realBase)) {
        throw new PathDeniedError('Não é permitido excluir o diretório raiz da aplicação.');
      }
    }
  }
}
