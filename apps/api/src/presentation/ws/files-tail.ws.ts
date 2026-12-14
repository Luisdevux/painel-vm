import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import type { AuditService } from '../../application/audit/audit.service.js';
import { PathPolicy } from '../../domain/policies/path-policy.js';
import { buildSafeSubprocessEnv } from '../../infrastructure/os/command-runner.js';

const MAX_TAIL_STREAMS = 8;
let activeTailStreams = 0;

function readTailChunkSync(filePath: string, maxBytes = 256 * 1024): string {
  const st = fs.statSync(filePath);
  const start = Math.max(0, st.size - maxBytes);
  const len = st.size - start;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(len);
    if (len > 0) fs.readSync(fd, buf, 0, len, start);
    return buf.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Tail ao vivo de arquivos de log via WebSocket (`tail -n 200 -F`, zero shell).
 * Valida estritamente o caminho via PathPolicy (rootMode exige PIN Sudo ativo).
 */
export async function registerFilesTailWs(
  app: FastifyInstance,
  deps: { aplicacoesRoot: string; repoRoot?: string; audit?: AuditService },
): Promise<void> {
  app.get('/api/files/tail', { websocket: true }, (socket, request) => {
    const sendJson = (payload: Record<string, unknown>) => {
      if (socket.readyState !== 1) return;
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // socket closing
      }
    };

    const actor = request.actor;
    if (!actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    if (activeTailStreams >= MAX_TAIL_STREAMS) {
      sendJson({ type: 'error', message: 'Limite de streams de tail simultâneos atingido.' });
      socket.close(1008, 'TOO_MANY_STREAMS');
      return;
    }

    const q = request.query as { path?: string; rootMode?: string; lines?: string };
    const rootMode = q.rootMode === 'true' || q.rootMode === '1';
    const lines = Math.max(10, Math.min(1000, Number.parseInt(q.lines ?? '200', 10) || 200));

    if (rootMode && !actor.sudoActive) {
      sendJson({
        type: 'error',
        code: 'SUDO_REQUIRED',
        message: 'Modo root no tail ao vivo exige desbloqueio via PIN.',
      });
      socket.close(1008, 'SUDO_REQUIRED');
      return;
    }

    let resolvedPath: string;
    try {
      resolvedPath = PathPolicy.resolveSafePath({
        baseDir: deps.aplicacoesRoot,
        requestedPath: q.path ?? '',
        rootMode,
        sudoActive: actor.sudoActive,
      });
      // Impede tail em arquivos sensíveis do próprio painel sem PIN Sudo
      if (deps.repoRoot && !actor.sudoActive && PathPolicy.isInsideDirectory(resolvedPath, deps.repoRoot)) {
        sendJson({
          type: 'error',
          code: 'SUDO_REQUIRED',
          message: 'Acesso aos arquivos do próprio painel exige desbloqueio via PIN.',
        });
        socket.close(1008, 'SUDO_REQUIRED');
        return;
      }
      // Em rootMode, arquivos root-only (ex.: /var/log/auth.log) podem dar EACCES ao statSync como ubuntu;
      // só rejeita imediatamente se for diretório visível ou inexistente no modo normal.
      if (!rootMode) {
        if (!fs.existsSync(resolvedPath) || fs.statSync(resolvedPath).isDirectory()) {
          throw new Error('Arquivo alvo não existe ou é um diretório.');
        }
      } else {
        try {
          if (fs.statSync(resolvedPath).isDirectory()) {
            throw new Error('Não é possível fazer tail de um diretório.');
          }
        } catch (stErr) {
          const code = (stErr as NodeJS.ErrnoException).code;
          if (code && code !== 'EACCES' && code !== 'EPERM') {
            throw new Error('Arquivo alvo não existe ou está inacessível.');
          }
          if (!code) throw stErr;
        }
      }
    } catch (err) {
      sendJson({
        type: 'error',
        message: err instanceof Error ? err.message : 'Caminho inválido para tail.',
      });
      socket.close(1008, 'Invalid path');
      return;
    }

    const useSudo = rootMode && actor.sudoActive;
    let child: ChildProcess | null = null;
    let closed = false;
    activeTailStreams += 1;
    const decoder = new StringDecoder('utf8');

    const cleanup = () => {
      if (closed) return;
      closed = true;
      activeTailStreams = Math.max(0, activeTailStreams - 1);
      if (child) {
        const pid = child.pid;
        try {
          child.stdout?.destroy();
          child.stderr?.destroy();
        } catch {
          // noop
        }
        if (useSudo && pid) {
          execFile(
            'sudo',
            ['-n', '--', 'kill', '-TERM', String(pid)],
            { timeout: 3000, env: buildSafeSubprocessEnv() },
            () => undefined,
          );
        } else {
          try {
            child.kill('SIGTERM');
          } catch {
            // noop
          }
        }
        child = null;
      }
    };

    if (rootMode && deps.audit) {
      void deps.audit.record({
        actorEmail: actor.email,
        action: 'files.tail.root',
        resource: 'file',
        target: resolvedPath,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
    }

    let alive = true;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    const fullCleanup = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      cleanup();
    };
    heartbeat = setInterval(() => {
      if (closed) {
        fullCleanup();
        return;
      }
      if (!alive) {
        fullCleanup();
        try {
          socket.terminate();
        } catch {
          // noop
        }
        return;
      }
      alive = false;
      try {
        socket.ping();
      } catch {
        fullCleanup();
      }
    }, 30_000);
    heartbeat.unref();

    socket.on('pong', () => {
      alive = true;
    });
    socket.on('close', fullCleanup);
    socket.on('error', fullCleanup);

    if (process.platform !== 'linux') {
      // Fallback para dev Windows: lê apenas últimos 256 KiB do arquivo
      try {
        const content = readTailChunkSync(resolvedPath);
        const tailText = content.split(/\r?\n/).slice(-lines).join('\n');
        sendJson({ type: 'log', data: `${tailText}\n` });
      } catch (err) {
        sendJson({ type: 'error', message: err instanceof Error ? err.message : 'Erro ao ler arquivo.' });
      }
      return;
    }

    const bin = useSudo ? 'sudo' : 'tail';
    const args = useSudo
      ? ['-n', '--', 'tail', '-n', String(lines), '-F', resolvedPath]
      : ['-n', String(lines), '-F', resolvedPath];

    child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildSafeSubprocessEnv(),
    });

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = decoder.write(chunk);
      if (text) sendJson({ type: 'log', data: text });
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text && !text.includes('file truncated')) {
        sendJson({ type: 'info', data: text });
      }
    });

    child.on('error', (err) => {
      if (closed) return;
      sendJson({ type: 'error', message: `Erro ao executar tail: ${err.message}` });
      socket.close(1011, 'TAIL_ERROR');
    });

    child.on('close', () => {
      if (closed) return;
      const rem = decoder.end();
      if (rem) sendJson({ type: 'log', data: rem });
      if (socket.readyState === 1) socket.close(1000, 'EOF');
    });
  });
}
