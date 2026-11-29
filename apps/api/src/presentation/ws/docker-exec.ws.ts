import type { Duplex } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import type { AuditService } from '../../application/audit/audit.service.js';
import {
  assertSafeDockerShell,
  assertValidDockerId,
} from '../../domain/policies/docker-validators.js';
import type { DockerEngineClient } from '../../infrastructure/docker/docker-client.js';

interface ExecClientMsg {
  type?: 'input' | 'resize';
  data?: string;
  cols?: number;
  rows?: number;
}

/**
 * Exec interativo TTY dentro de containers Docker via Engine API Hijack (ZERO shell no host).
 * Exige Modo Elevado (PIN) + shell na allowlist (sh | bash | ash).
 */
export async function registerDockerExecWs(
  app: FastifyInstance,
  deps: { client: DockerEngineClient; audit: AuditService },
): Promise<void> {
  app.get('/api/docker/exec', { websocket: true }, async (socket, request) => {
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
    if (!actor.sudoActive) {
      sendJson({
        type: 'error',
        code: 'SUDO_REQUIRED',
        message: 'Exec em containers Docker exige desbloqueio via PIN (modo elevado).',
      });
      socket.close(1008, 'SUDO_REQUIRED');
      return;
    }

    const q = request.query as { id?: string; shell?: string };
    let containerId: string;
    let shell: string;
    try {
      containerId = assertValidDockerId(q.id ?? '', 'container');
      shell = assertSafeDockerShell(q.shell);
    } catch (err) {
      sendJson({
        type: 'error',
        message: err instanceof Error ? err.message : 'Parâmetros inválidos.',
      });
      socket.close(1008, 'Invalid params');
      return;
    }

    if (!deps.client.hasSocketFile()) {
      sendJson({ type: 'error', message: 'Docker Engine indisponível.' });
      socket.close(1011, 'DOCKER_UNAVAILABLE');
      return;
    }

    let closed = false;
    let activeExecId: string | null = null;
    let activeStream: Duplex | null = null;
    let pendingResize: { cols: number; rows: number } | null = null;

    const applyResize = (execId: string, cols: number, rows: number) => {
      void deps.client
        .requestJson({
          method: 'POST',
          path: `/exec/${encodeURIComponent(execId)}/resize?h=${rows}&w=${cols}`,
        })
        .catch(() => undefined);
    };

    socket.on('close', () => {
      closed = true;
      try {
        activeStream?.destroy();
      } catch {
        // noop
      }
      activeStream = null;
    });

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      try {
        const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
        const msg = JSON.parse(text) as ExecClientMsg;
        if (msg.type === 'input' && typeof msg.data === 'string') {
          if (activeStream && !activeStream.destroyed && activeStream.writable) {
            activeStream.write(msg.data);
          }
        } else if (
          msg.type === 'resize' &&
          typeof msg.cols === 'number' &&
          typeof msg.rows === 'number'
        ) {
          const cols = Math.max(20, Math.min(300, Math.floor(msg.cols)));
          const rows = Math.max(5, Math.min(120, Math.floor(msg.rows)));
          if (activeExecId) {
            applyResize(activeExecId, cols, rows);
          } else {
            pendingResize = { cols, rows };
          }
        }
      } catch {
        // Ignora frame malformado
      }
    });

    void deps.audit.record({
      actorEmail: actor.email,
      action: 'docker.container.exec',
      resource: 'docker-container',
      target: containerId,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { shell },
    });

    try {
      const created = await deps.client.requestJson<{ Id: string }>({
        method: 'POST',
        path: `/containers/${encodeURIComponent(containerId)}/exec`,
        body: {
          AttachStdin: true,
          AttachStdout: true,
          AttachStderr: true,
          Tty: true,
          Cmd: [shell],
        },
      });

      if (closed || socket.readyState !== 1) return;

      const execId = created.Id;
      const { socket: dockerStream, initialHead } = await deps.client.startExecHijack(execId);

      if (closed || socket.readyState !== 1) {
        try {
          dockerStream.destroy();
        } catch {
          // noop
        }
        return;
      }

      activeExecId = execId;
      activeStream = dockerStream;

      const decoder = new StringDecoder('utf8');
      sendJson({ type: 'ready', id: containerId, shell });
      const queuedResize = pendingResize as { cols: number; rows: number } | null;
      if (queuedResize) {
        applyResize(execId, queuedResize.cols, queuedResize.rows);
        pendingResize = null;
      }
      if (initialHead.length > 0) {
        const text = decoder.write(initialHead);
        if (text) sendJson({ type: 'output', data: text });
      }

      dockerStream.on('data', (chunk: Buffer) => {
        const text = decoder.write(chunk);
        if (text) sendJson({ type: 'output', data: text });
      });

      dockerStream.on('close', () => {
        const tail = decoder.end();
        if (tail) sendJson({ type: 'output', data: tail });
        if (!closed && socket.readyState === 1) {
          sendJson({ type: 'exit', status: 'Done' });
          socket.close(1000, 'Exec finished');
        }
      });

      dockerStream.on('error', (err) => {
        if (!closed && socket.readyState === 1) {
          sendJson({ type: 'error', message: err.message });
          socket.close(1011, 'Docker stream error');
        }
      });
    } catch (err) {
      if (closed) return;
      sendJson({
        type: 'error',
        message: err instanceof Error ? err.message : 'Falha ao iniciar exec no container Docker.',
      });
      if (socket.readyState === 1) {
        socket.close(1011, 'EXEC_ERROR');
      }
    }
  });
}
