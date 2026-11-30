import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import { PathPolicy } from '../../domain/policies/path-policy.js';

/**
 * Tail ao vivo de arquivos de log via WebSocket (`tail -n 200 -f`, zero shell).
 * Valida estritamente o caminho via PathPolicy (rootMode exige PIN Sudo ativo).
 */
export async function registerFilesTailWs(
  app: FastifyInstance,
  deps: { aplicacoesRoot: string },
): Promise<void> {
  app.get('/api/files/tail', { websocket: true }, (socket, request) => {
    const sendJson = (payload: Record<string, unknown>) => {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(payload));
      }
    };

    const actor = request.actor;
    if (!actor) {
      socket.close(1008, 'Unauthorized');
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
      if (!fs.existsSync(resolvedPath) || fs.statSync(resolvedPath).isDirectory()) {
        throw new Error('Arquivo alvo não existe ou é um diretório.');
      }
    } catch (err) {
      sendJson({
        type: 'error',
        message: err instanceof Error ? err.message : 'Caminho inválido para tail.',
      });
      socket.close(1008, 'Invalid path');
      return;
    }

    let child: ChildProcess | null = null;
    const decoder = new StringDecoder('utf8');

    const cleanup = () => {
      if (child && !child.killed) {
        try {
          child.kill('SIGTERM');
        } catch {
          // noop
        }
      }
      child = null;
    };

    socket.on('close', cleanup);

    if (process.platform !== 'linux') {
      // Fallback para dev Windows: envia últimas linhas do arquivo
      try {
        const content = fs.readFileSync(resolvedPath, 'utf8');
        const tailText = content.split(/\r?\n/).slice(-lines).join('\n');
        sendJson({ type: 'log', data: `${tailText}\n` });
      } catch (err) {
        sendJson({ type: 'error', message: err instanceof Error ? err.message : 'Erro ao ler arquivo.' });
      }
      return;
    }

    const useSudo = rootMode && actor.sudoActive;
    const bin = useSudo ? 'sudo' : 'tail';
    const args = useSudo
      ? ['-n', '--', 'tail', '-n', String(lines), '-F', resolvedPath]
      : ['-n', String(lines), '-F', resolvedPath];

    child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });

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
      sendJson({ type: 'error', message: `Erro ao executar tail: ${err.message}` });
      socket.close(1011, 'TAIL_ERROR');
    });

    child.on('close', () => {
      const rem = decoder.end();
      if (rem) sendJson({ type: 'log', data: rem });
      if (socket.readyState === 1) socket.close(1000, 'EOF');
    });
  });
}
