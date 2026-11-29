import { PassThrough, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import type { AuditService } from '../../application/audit/audit.service.js';
import {
  assertSafeExecShell,
  assertValidK8sName,
} from '../../domain/policies/k8s-validators.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

interface ExecClientMsg {
  type?: 'input' | 'resize';
  data?: string;
  cols?: number;
  rows?: number;
}

interface ResizableWritable extends Writable {
  columns: number;
  rows: number;
}

/**
 * Exec interativo dentro de container K8s via API nativa @kubernetes/client-node (ZERO shell-out kubectl).
 * Exige modo elevado (PIN) + shell na allowlist (sh | bash | ash).
 * Nota: com tty=true, stderr DEVE ser null (K3s/containerd rejeita tty=true + stderr=true).
 */
export async function registerK8sExecWs(
  app: FastifyInstance,
  deps: { provider: K8sClientProvider; audit: AuditService },
): Promise<void> {
  app.get('/api/k8s/exec', { websocket: true }, async (socket, request) => {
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
        message: 'Exec em containers exige desbloqueio via PIN (modo elevado).',
      });
      socket.close(1008, 'SUDO_REQUIRED');
      return;
    }

    const q = request.query as Record<string, string | undefined>;
    let ns: string;
    let pod: string;
    let container: string;
    let shell: string;
    const initCols = Math.max(20, Math.min(300, Number.parseInt(q.cols ?? '120', 10) || 120));
    const initRows = Math.max(5, Math.min(120, Number.parseInt(q.rows ?? '32', 10) || 32));

    try {
      ns = assertValidK8sName(q.ns ?? '', 'namespace');
      pod = assertValidK8sName(q.pod ?? '', 'pod');
      container = q.container ? assertValidK8sName(q.container, 'container') : '';
      shell = assertSafeExecShell(q.shell);
    } catch (err) {
      sendJson({
        type: 'error',
        message: err instanceof Error ? err.message : 'Parâmetros inválidos',
      });
      socket.close(1008, 'Invalid params');
      return;
    }

    if (!deps.provider.isAvailable()) {
      sendJson({ type: 'error', message: 'K3s indisponível neste ambiente.' });
      socket.close(1011, 'K8S_UNAVAILABLE');
      return;
    }

    let closed = false;
    let k8sWs: { close: () => void } | null = null;
    const stdinStream = new PassThrough();
    stdinStream.on('error', () => {
      // noop
    });

    const cleanupK8s = () => {
      try {
        stdinStream.end();
      } catch {
        // noop
      }
      try {
        k8sWs?.close();
      } catch {
        // noop
      }
      k8sWs = null;
    };

    const decoder = new StringDecoder('utf8');
    const stdoutWriter = Object.assign(
      new Writable({
        write(chunk: Buffer | string, _enc, cb) {
          if (!closed && socket.readyState === 1) {
            const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
            if (text) sendJson({ type: 'output', data: text });
          }
          cb();
        },
        final(cb) {
          const rem = decoder.end();
          if (rem && !closed && socket.readyState === 1) {
            sendJson({ type: 'output', data: rem });
          }
          cb();
        },
      }),
      { columns: initCols, rows: initRows },
    ) as ResizableWritable;
    stdoutWriter.on('error', () => {
      // noop
    });

    let pendingResize: { cols: number; rows: number } | null = null;

    socket.on('close', () => {
      closed = true;
      cleanupK8s();
    });

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      try {
        const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
        const msg = JSON.parse(text) as ExecClientMsg;
        if (msg.type === 'input' && typeof msg.data === 'string') {
          if (k8sWs && !stdinStream.destroyed && stdinStream.writable) {
            stdinStream.write(msg.data);
          }
        } else if (
          msg.type === 'resize' &&
          typeof msg.cols === 'number' &&
          typeof msg.rows === 'number'
        ) {
          const cols = Math.max(20, Math.min(300, Math.floor(msg.cols)));
          const rows = Math.max(5, Math.min(120, Math.floor(msg.rows)));
          if (k8sWs) {
            stdoutWriter.columns = cols;
            stdoutWriter.rows = rows;
            stdoutWriter.emit('resize');
          } else {
            pendingResize = { cols, rows };
          }
        }
      } catch {
        // Ignora frame inválido
      }
    });

    const { exec, core } = deps.provider.requireClients();
    if (!container) {
      try {
        const podObj = await core.readNamespacedPod({ namespace: ns, name: pod });
        container = podObj.spec?.containers?.[0]?.name ?? '';
      } catch {
        // Fallback deixará API reportar erro claro
      }
    }

    if (closed || socket.readyState !== 1) return;

    void deps.audit.record({
      actorEmail: actor.email,
      action: 'k8s.pod.exec',
      resource: 'pod',
      target: `${ns}/${pod}/${container || 'default'}`,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { shell },
    });

    try {
      const wsConn = await exec.exec(
        ns,
        pod,
        container,
        [shell],
        stdoutWriter,
        null, // K3s/containerd rejeita tty=true junto com stderr=true
        stdinStream,
        true,
        (status) => {
          if (!closed && socket.readyState === 1) {
            sendJson({
              type: 'exit',
              status: status.status ?? 'Done',
              message: status.message ?? '',
            });
            socket.close(1000, 'Exec finished');
          }
        },
      );

      if (closed || socket.readyState !== 1) {
        try {
          stdinStream.end();
          wsConn.close();
        } catch {
          // noop
        }
        return;
      }

      k8sWs = wsConn;

      wsConn.on('close', () => {
        try {
          stdinStream.end();
        } catch {
          // noop
        }
        if (!closed && socket.readyState === 1) {
          sendJson({ type: 'exit', status: 'Done', message: '' });
          socket.close(1000, 'Exec closed');
        }
      });

      wsConn.on('error', (err: Error) => {
        try {
          stdinStream.end();
        } catch {
          // noop
        }
        if (!closed && socket.readyState === 1) {
          sendJson({ type: 'error', message: err.message || 'Conexão K8s exec interrompida.' });
          socket.close(1011, 'K8S_EXEC_ERROR');
        }
      });

      const queuedResize = pendingResize as { cols: number; rows: number } | null;
      if (queuedResize) {
        stdoutWriter.columns = queuedResize.cols;
        stdoutWriter.rows = queuedResize.rows;
        stdoutWriter.emit('resize');
        pendingResize = null;
      }

      sendJson({ type: 'ready', ns, pod, container, shell });
    } catch (err) {
      if (closed) return;
      sendJson({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Falha ao iniciar exec (containers distroless/scratch podem não possuir shell).',
      });
      if (socket.readyState === 1) {
        socket.close(1011, 'EXEC_ERROR');
      }
    }
  });
}
