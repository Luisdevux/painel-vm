import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import { parseJournalJsonLines } from '../../application/host/systemd.service.js';
import { assertSafeSystemdUnit } from '../../domain/policies/host-validators.js';
import { buildSafeSubprocessEnv } from '../../infrastructure/os/command-runner.js';

const MAX_JOURNAL_STREAMS = 6;
let activeJournalStreams = 0;

export async function registerHostJournalWs(app: FastifyInstance): Promise<void> {
  app.get('/api/host/journal/stream', { websocket: true }, (socket, request) => {
    const sendJson = (payload: unknown) => {
      if (socket.readyState !== 1) return;
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // noop
      }
    };

    if (!request.actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }
    if (activeJournalStreams >= MAX_JOURNAL_STREAMS) {
      sendJson({ type: 'error', message: 'Limite de streams journalctl simultâneos atingido.' });
      socket.close(1008, 'TOO_MANY_STREAMS');
      return;
    }

    const q = request.query as { unit?: string; priority?: string; lines?: string };
    let safeUnit: string | null = null;
    try {
      safeUnit = q.unit?.trim() ? assertSafeSystemdUnit(q.unit) : null;
    } catch (err) {
      sendJson({ type: 'error', message: err instanceof Error ? err.message : 'Unit inválida.' });
      socket.close(1008, 'INVALID_UNIT');
      return;
    }

    const lines = Math.max(10, Math.min(300, Number.parseInt(q.lines ?? '80', 10) || 80));
    const priority = q.priority ?? 'all';

    if (process.platform !== 'linux') {
      sendJson({
        type: 'entry',
        data: {
          ts: new Date().toISOString(),
          unit: safeUnit ?? 'dev',
          priority: 6,
          message: '[dev] Stream ao vivo do journalctl -f disponível em ambiente Linux.',
        },
      });
      return;
    }

    const args = ['-n', '--', 'journalctl', '-f', '-n', String(lines), '--no-pager', '-o', 'json'];
    if (safeUnit) args.push('-u', safeUnit);
    if (priority === 'err') args.push('-p', '0..3');
    else if (priority === 'warning') args.push('-p', '0..4');
    else if (priority === 'info') args.push('-p', '0..6');

    let closed = false;
    let child: ChildProcess | null = null;
    activeJournalStreams += 1;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      activeJournalStreams = Math.max(0, activeJournalStreams - 1);
      if (child) {
        const pid = child.pid;
        try {
          child.stdout?.destroy();
          child.stderr?.destroy();
        } catch {
          // noop
        }
        // Processo sudo pertence a UID 0 (child.kill retorna false com EPERM sem lançar exceção)
        if (pid) {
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

    try {
      child = spawn('sudo', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', LANG: 'C.UTF-8' },
      });
    } catch (err) {
      sendJson({ type: 'error', message: err instanceof Error ? err.message : 'Falha ao iniciar journalctl.' });
      socket.close(1011, 'SPAWN_ERROR');
      return;
    }

    const decoder = new StringDecoder('utf8');
    let lineBuf = '';
    const MAX_LINE_BUF = 512 * 1024;

    child.stdout?.on('data', (chunk: Buffer) => {
      if (closed) return;
      lineBuf += decoder.write(chunk);
      if (lineBuf.length > MAX_LINE_BUF) {
        lineBuf = lineBuf.slice(-MAX_LINE_BUF);
      }
      const parts = lineBuf.split('\n');
      lineBuf = parts.pop() ?? '';
      if (parts.length > 0) {
        const entries = parseJournalJsonLines(parts.join('\n'));
        for (const entry of entries) {
          sendJson({ type: 'entry', data: entry });
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (closed) return;
      const msg = chunk.toString('utf8').trim();
      if (msg) sendJson({ type: 'error', message: msg });
    });

    child.on('error', (err) => {
      if (closed) return;
      sendJson({ type: 'error', message: err.message || 'Erro ao executar journalctl -f.' });
      socket.close(1011, 'JOURNAL_ERROR');
    });

    child.on('close', () => {
      if (closed) return;
      const rem = (lineBuf + decoder.end()).trim();
      if (rem) {
        for (const entry of parseJournalJsonLines(rem)) {
          sendJson({ type: 'entry', data: entry });
        }
      }
      sendJson({ type: 'end' });
      socket.close(1000, 'EOF');
    });

    sendJson({ type: 'ready', unit: safeUnit });
  });
}
