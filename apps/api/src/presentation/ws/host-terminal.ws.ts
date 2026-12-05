import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { AuditService } from '../../application/audit/audit.service.js';
import { PathPolicy } from '../../domain/policies/path-policy.js';
import type { PtyManager } from '../../infrastructure/os/pty-manager.js';

interface TerminalClientMessage {
  type?: 'input' | 'resize';
  data?: string;
  cols?: number;
  rows?: number;
}

export async function registerHostTerminalWs(
  app: FastifyInstance,
  deps: { ptyManager: PtyManager; audit: AuditService; aplicacoesRoot: string },
): Promise<void> {
  app.get('/api/host/terminal', { websocket: true }, (socket, request) => {
    const actor = request.actor;
    if (!actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    const query = request.query as Record<string, string | undefined>;
    const asRoot = query.asRoot === 'true';
    const rootMode = query.rootMode === 'true';
    const cols = Number.parseInt(query.cols ?? '120', 10) || 120;
    const rows = Number.parseInt(query.rows ?? '32', 10) || 32;

    const sendJson = (payload: Record<string, unknown>) => {
      if (socket.readyState !== 1) return;
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // socket closing
      }
    };

    // OWASP A01: qualquer shell interativo no host (mesmo como ubuntu) acessa .env, kubeconfig e sudoers — exige PIN Sudo
    if (!actor.sudoActive) {
      sendJson({
        type: 'error',
        code: 'SUDO_REQUIRED',
        message: 'Acesso ao terminal interativo do host exige desbloqueio via PIN (modo elevado).',
      });
      socket.close(1008, 'SUDO_REQUIRED');
      return;
    }

    let resolvedCwd: string | undefined;
    if (query.cwd?.trim()) {
      try {
        const candidate = PathPolicy.resolveSafePath({
          baseDir: deps.aplicacoesRoot,
          requestedPath: query.cwd.trim(),
          rootMode,
          sudoActive: actor.sudoActive,
        });
        if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
          resolvedCwd = candidate;
        }
      } catch (err) {
        sendJson({
          type: 'error',
          message: err instanceof Error ? err.message : 'Diretório inicial negado pela política de caminhos.',
        });
        socket.close(1008, 'PATH_DENIED');
        return;
      }
    }

    let session;
    try {
      session = deps.ptyManager.spawnSession({ asRoot, cols, rows, cwd: resolvedCwd });
    } catch (err) {
      sendJson({
        type: 'error',
        message: err instanceof Error ? err.message : 'Falha ao iniciar terminal PTY.',
      });
      socket.close(1011, 'PTY_ERROR');
      return;
    }

    void deps.audit.record({
      actorEmail: actor.email,
      action: asRoot ? 'host.terminal.open.root' : 'host.terminal.open.user',
      resource: 'terminal',
      target: session.shell,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });

    sendJson({
      type: 'ready',
      sessionId: session.id,
      shell: session.shell,
      asRoot: session.asRoot,
    });

    session.onData((chunk) => {
      sendJson({ type: 'output', data: chunk });
    });

    session.onExit((code) => {
      sendJson({ type: 'exit', code });
      if (socket.readyState === 1) {
        socket.close(1000, 'Exited');
      }
    });

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      try {
        const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
        const msg = JSON.parse(text) as TerminalClientMessage;
        if (msg.type === 'input' && typeof msg.data === 'string') {
          session.write(msg.data);
        } else if (
          msg.type === 'resize' &&
          typeof msg.cols === 'number' &&
          typeof msg.rows === 'number'
        ) {
          session.resize(msg.cols, msg.rows);
        }
      } catch {
        // Ignora frame inválido
      }
    });

    socket.on('close', () => {
      session.kill();
    });
  });
}
