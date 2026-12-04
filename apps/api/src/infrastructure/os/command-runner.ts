import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { CommandFailedError } from '../../domain/errors/app-error.js';
import { assertCommandAllowed } from '../../domain/policies/command-allowlist.js';

const execFileAsync = promisify(execFile);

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

    const execBinary = useSudo ? 'sudo' : binary;
    const execArgs = useSudo ? ['-n', '--', binary, ...args] : [...args];

    try {
      const { stdout, stderr } = await execFileAsync(execBinary, execArgs, {
        shell: false,
        timeout: options.timeoutMs ?? 15_000,
        maxBuffer: options.maxBufferBytes ?? 4 * 1024 * 1024,
        cwd: options.cwd,
        env: {
          PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
          HOME: process.env.HOME ?? os.homedir(),
          LANG: 'C.UTF-8',
          ...(options.extraEnv ?? {}),
        },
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
