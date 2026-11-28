import type { FastifyInstance } from 'fastify';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { PtyManager } from '../../infrastructure/os/pty-manager.js';

interface TerminalClientMessage {
  type?: 'input' | 'resize';
  data?: string;
  cols?: number;
  rows?: number;
}

export async function registerHostTerminalWs(
  app: FastifyInstance,
  deps: { ptyManager: PtyManager; audit: AuditService },
): Promise<void> {
  app.get('/api/host/terminal', { websocket: true }, (socket, request) => {
    const actor = request.actor;
    if (!actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    const query = request.query as Record<string, string | undefined>;
    const asRoot = query.asRoot === 'true';
    const cols = Number.parseInt(query.cols ?? '120', 10) || 120;
    const rows = Number.parseInt(query.rows ?? '32', 10) || 32;

    if (asRoot && !actor.sudoActive) {
      socket.send(
        JSON.stringify({
          type: 'error',
          code: 'SUDO_REQUIRED',
          message: 'Terminal root exige desbloqueio via PIN (modo elevado).',
        }),
      );
      socket.close(1008, 'SUDO_REQUIRED');
      return;
    }

    let session;
    try {
      session = deps.ptyManager.spawnSession({ asRoot, cols, rows });
    } catch (err) {
      socket.send(
        JSON.stringify({
          type: 'error',
          message: err instanceof Error ? err.message : 'Falha ao iniciar terminal PTY.',
        }),
      );
      socket.close(1011, 'PTY_ERROR');
      return;
    }

    void deps.audit.record({
      actorEmail: actor.email,
      action: asRoot ? 'host.terminal.open.root' : 'host.terminal.open.ubuntu',
      resource: 'terminal',
      target: session.shell,
      elevated: asRoot,
      status: 'success',
      ip: request.ip,
    });

    socket.send(
      JSON.stringify({
        type: 'ready',
        sessionId: session.id,
        shell: session.shell,
        asRoot: session.asRoot,
      }),
    );

    session.onData((chunk) => {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify({ type: 'output', data: chunk }));
      }
    });

    session.onExit((code) => {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify({ type: 'exit', code }));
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
