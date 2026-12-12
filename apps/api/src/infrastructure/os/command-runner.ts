import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { CommandFailedError } from '../../domain/errors/app-error.js';
import { assertCommandAllowed } from '../../domain/policies/command-allowlist.js';

const execFileAsync = promisify(execFile);

const SAFE_SUDO_ENV_KEYS = new Set(['DEBIAN_FRONTEND', 'NEEDRESTART_MODE', 'LANG', 'LC_ALL', 'TZ']);

/**
 * Monta ambiente mínimo sanitizado para subprocessos (nunca vaza segredos de process.env como MONGODB_URI/SUDO_COOKIE_SECRET).
 */
export function buildSafeSubprocessEnv(extraEnv?: Record<string, string>): Record<string, string> {
  return {
    PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: process.env.HOME ?? os.homedir(),
    LANG: 'C.UTF-8',
    ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
    ...(extraEnv ?? {}),
  };
}

export interface RunCommandOptions {
  useSudo?: boolean;
  timeoutMs?: number;
  maxBufferBytes?: number;
  cwd?: string;
  /** Permite retornar { stdout, stderr, exitCode } sem lançar erro em códigos de saída não-zero (ex.: ping, du parcial). */
  allowNonZeroExit?: boolean;
  /** Variáveis de ambiente adicionais seguras (ex.: DEBIAN_FRONTEND=noninteractive para apt-get). */
  extraEnv?: Record<string, string>;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode?: number;
}

/**
 * Gateway único para execução de comandos no SO.
 * Usa exclusivamente execFile (shell: false) + allowlist explícita — elimina Command Injection.
 */
export class CommandRunner {
  async run(
    binary: string,
    args: readonly string[] = [],
    options: RunCommandOptions = {},
  ): Promise<CommandResult> {
    const useSudo = options.useSudo ?? false;
    assertCommandAllowed(binary, args, useSudo);

    const sudoEnvAssignments =
      useSudo && options.extraEnv
        ? Object.entries(options.extraEnv)
            .filter(([k, v]) => SAFE_SUDO_ENV_KEYS.has(k) && /^[a-zA-Z0-9._:@/-]{1,64}$/.test(v))
            .map(([k, v]) => `${k}=${v}`)
        : [];

    const execBinary = useSudo ? 'sudo' : binary;
    const execArgs = useSudo
      ? sudoEnvAssignments.length > 0
        ? ['-n', '--', 'env', ...sudoEnvAssignments, binary, ...args]
        : ['-n', '--', binary, ...args]
      : [...args];

    try {
      const { stdout, stderr } = await execFileAsync(execBinary, execArgs, {
        shell: false,
        timeout: options.timeoutMs ?? 15_000,
        maxBuffer: options.maxBufferBytes ?? 4 * 1024 * 1024,
        cwd: options.cwd,
        env: buildSafeSubprocessEnv(options.extraEnv),
      });
      return { stdout, stderr, exitCode: 0 };
    } catch (err) {
      const error = err as NodeJS.ErrnoException & {
        stdout?: string;
        stderr?: string;
        code?: number | string;
        killed?: boolean;
      };
      if (options.allowNonZeroExit && typeof error.code === 'number' && !error.killed) {
        return {
          stdout: error.stdout ?? '',
          stderr: error.stderr ?? '',
          exitCode: error.code,
        };
      }
      throw new CommandFailedError(`Falha ao executar ${binary}: ${error.message}`, {
        binary,
        code: error.code,
        stderr: error.stderr?.slice(0, 1000),
      });
    }
  }
}
