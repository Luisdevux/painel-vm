import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { ForbiddenError } from '../../domain/errors/app-error.js';

export interface PtySessionHandle {
  id: string;
  asRoot: boolean;
  shell: string;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: () => void;
  onData: (cb: (chunk: string) => void) => void;
  onExit: (cb: (code: number) => void) => void;
}

const MAX_SESSIONS = 6;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export class PtyManager {
  private readonly activeSessions = new Map<string, () => void>();
  private readonly bridgePath: string;

  constructor(repoRoot: string) {
    this.bridgePath = path.resolve(repoRoot, 'apps/api/src/infrastructure/os/pty-bridge.py');
  }

  getActiveCount(): number {
    return this.activeSessions.size;
  }

  spawnSession(opts: { asRoot: boolean; cols: number; rows: number; cwd?: string }): PtySessionHandle {
    if (this.activeSessions.size >= MAX_SESSIONS) {
      throw new ForbiddenError(`Limite máximo de ${MAX_SESSIONS} terminais simultâneos atingido.`);
    }

    const id = crypto.randomUUID();
    const cols = Math.max(20, Math.min(400, Math.floor(opts.cols || 120)));
    const rows = Math.max(5, Math.min(200, Math.floor(opts.rows || 32)));

    if (process.platform === 'linux') {
      return this.spawnLinuxPty(id, opts.asRoot, cols, rows, opts.cwd);
    }
    return this.spawnFallbackShell(id, opts.asRoot, opts.cwd);
  }

  private spawnLinuxPty(
    id: string,
    asRoot: boolean,
    cols: number,
    rows: number,
    initialCwd?: string,
  ): PtySessionHandle {
    const shell = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
    const bin = asRoot ? 'sudo' : '/usr/bin/python3';
    const bridgeArgs = [this.bridgePath, shell, String(cols), String(rows)];
    if (initialCwd) bridgeArgs.push(initialCwd);
    const args = asRoot
      ? ['-n', '--', '/usr/bin/python3', '-u', ...bridgeArgs]
      : ['-u', ...bridgeArgs];

    const safeCwd = process.env.HOME && fs.existsSync(process.env.HOME) ? process.env.HOME : '/tmp';

    const child = spawn(bin, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      // Não usar /root como cwd do spawn antes do sudo: o chdir ocorre ainda como usuário ubuntu (0700 -> EACCES).
      // O pty-bridge.py executa os.chdir(os.path.expanduser('~')) já após a troca de UID pelo sudo.
      cwd: safeCwd,
      env: {
        PATH: process.env.PATH ?? '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
        HOME: asRoot ? '/root' : (process.env.HOME ?? os.homedir()),
        LANG: 'C.UTF-8',
        TERM: 'xterm-256color',
      },
    });

    const sendFrame = (payload: Record<string, unknown>) => {
      if (!child.killed && child.stdin.writable) {
        child.stdin.write(`${JSON.stringify(payload)}\n`);
      }
    };

    return this.wrapChildProcess(
      id,
      child,
      asRoot,
      shell,
      (data) => sendFrame({ t: 'i', d: Buffer.from(data, 'utf8').toString('base64') }),
      (c, r) => sendFrame({ t: 'r', c, r }),
    );
  }

  private spawnFallbackShell(id: string, asRoot: boolean, initialCwd?: string): PtySessionHandle {
    const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
    const args = process.platform === 'win32' ? ['-NoLogo', '-NoProfile'] : [];
    const child = spawn(shell, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(initialCwd && fs.existsSync(initialCwd) ? { cwd: initialCwd } : {}),
    });

    return this.wrapChildProcess(
      id,
      child,
      asRoot,
      shell,
      (data) => {
        if (!child.killed && child.stdin.writable) {
          child.stdin.write(data.replace(/\r/g, '\r\n'));
        }
      },
      () => {},
    );
  }

  private wrapChildProcess(
    id: string,
    child: ChildProcess,
    asRoot: boolean,
    shell: string,
    writeFn: (data: string) => void,
    resizeFn: (cols: number, rows: number) => void,
  ): PtySessionHandle {
    let idleTimer: NodeJS.Timeout | null = null;
    const dataListeners: Array<(chunk: string) => void> = [];
    const exitListeners: Array<(code: number) => void> = [];
    let closed = false;
    let exitEmitted = false;

    const emitExit = (code: number) => {
      if (exitEmitted) return;
      exitEmitted = true;
      for (const cb of exitListeners) cb(code);
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (idleTimer) clearTimeout(idleTimer);
      this.activeSessions.delete(id);
      // Fecha stdin primeiro para sinalizar EOF ao pty-bridge.py (funciona inclusive quando child roda como root via sudo e SIGTERM recebe EPERM).
      try {
        child.stdin?.end();
        child.stdin?.destroy();
      } catch {
        // noop
      }
      try {
        child.kill('SIGTERM');
      } catch {
        // já encerrado ou EPERM em filho sudo (já notificado via EOF no stdin)
      }
    };

    const bumpIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        cleanup();
      }, IDLE_TIMEOUT_MS);
      idleTimer.unref();
    };
    bumpIdle();

    this.activeSessions.set(id, cleanup);

    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');

    const emitText = (text: string) => {
      if (!text) return;
      for (const cb of dataListeners) cb(text);
    };

    child.stdin?.on('error', () => {
      // Ignora EPIPE quando o processo filho encerra durante escrita
    });
    child.stdout?.on('data', (chunk: Buffer | string) => {
      emitText(typeof chunk === 'string' ? chunk : stdoutDecoder.write(chunk));
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      emitText(typeof chunk === 'string' ? chunk : stderrDecoder.write(chunk));
    });
    child.on('error', (err) => {
      emitText(`\r\n[PTY erro ao iniciar processo: ${err.message}]\r\n`);
      cleanup();
      emitExit(1);
    });
    child.on('close', (code) => {
      emitText(stdoutDecoder.end());
      emitText(stderrDecoder.end());
      cleanup();
      emitExit(code ?? 0);
    });

    return {
      id,
      asRoot,
      shell,
      write: (data) => {
        bumpIdle();
        writeFn(data);
      },
      resize: (cols, rows) => {
        bumpIdle();
        resizeFn(cols, rows);
      },
      kill: cleanup,
      onData: (cb) => {
        dataListeners.push(cb);
      },
      onExit: (cb) => {
        exitListeners.push(cb);
      },
    };
  }

  killAll(): void {
    for (const killFn of this.activeSessions.values()) {
      killFn();
    }
    this.activeSessions.clear();
  }
}
