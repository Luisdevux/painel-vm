import { PassThrough, Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { AuditService } from '../../application/audit/audit.service.js';
import {
  assertSafeExecShell,
  assertValidK8sName,
} from '../../domain/policies/k8s-validators.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

interface ExecClientMsg {
  type?: 'input';
  data?: string;
}

/**
 * Exec interativo dentro de container K8s via API nativa @kubernetes/client-node (ZERO shell-out kubectl).
 * Exige modo elevado (PIN) + shell na allowlist (sh | bash | ash).
 */
export async function registerK8sExecWs(
  app: FastifyInstance,
  deps: { provider: K8sClientProvider; audit: AuditService },
): Promise<void> {
  app.get('/api/k8s/exec', { websocket: true }, async (socket, request) => {
    const actor = request.actor;
    if (!actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }
    if (!actor.sudoActive) {
      socket.send(
        JSON.stringify({
          type: 'error',
          code: 'SUDO_REQUIRED',
          message: 'Exec em containers exige desbloqueio via PIN (modo elevado).',
        }),
      );
      socket.close(1008, 'SUDO_REQUIRED');
      return;
    }

    const q = request.query as Record<string, string | undefined>;
    let ns: string;
    let pod: string;
    let container: string;
    let shell: string;

    try {
      ns = assertValidK8sName(q.ns ?? '', 'namespace');
      pod = assertValidK8sName(q.pod ?? '', 'pod');
      container = q.container ? assertValidK8sName(q.container, 'container') : '';
      shell = assertSafeExecShell(q.shell);
    } catch (err) {
      socket.send(
        JSON.stringify({
          type: 'error',
          message: err instanceof Error ? err.message : 'Parâmetros inválidos',
        }),
      );
      socket.close(1008, 'Invalid params');
      return;
    }

    if (!deps.provider.isAvailable()) {
      socket.send(JSON.stringify({ type: 'error', message: 'K3s indisponível neste ambiente.' }));
      socket.close(1011, 'K8S_UNAVAILABLE');
      return;
    }

    const { exec, core } = deps.provider.requireClients();
    if (!container) {
      try {
        const podObj = await core.readNamespacedPod({ namespace: ns, name: pod });
        container = podObj.spec?.containers?.[0]?.name ?? '';
      } catch {
        // Fallback deixará API reportar erro claro
      }
    }

    const stdinStream = new PassThrough();
    const makeWriter = () =>
      new Writable({
        write(chunk: Buffer | string, _enc, cb) {
          if (socket.readyState === 1) {
            socket.send(
              JSON.stringify({
                type: 'output',
                data: typeof chunk === 'string' ? chunk : chunk.toString('utf8'),
              }),
            );
          }
          cb();
        },
      });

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
      const k8sWs = await exec.exec(
        ns,
        pod,
        container,
        [shell],
        makeWriter(),
        makeWriter(),
        stdinStream,
        true,
        (status) => {
          if (socket.readyState === 1) {
            socket.send(
              JSON.stringify({
                type: 'exit',
                status: status.status ?? 'Done',
                message: status.message ?? '',
              }),
            );
            socket.close(1000, 'Exec finished');
          }
        },
      );

      socket.send(JSON.stringify({ type: 'ready', ns, pod, container, shell }));

      socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
        try {
          const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
          const msg = JSON.parse(text) as ExecClientMsg;
          if (msg.type === 'input' && typeof msg.data === 'string') {
            stdinStream.write(msg.data);
          }
        } catch {
          // Ignora frame inválido
        }
      });

      socket.on('close', () => {
        stdinStream.end();
        try {
          k8sWs.close();
        } catch {
          // noop
        }
      });
    } catch (err) {
      socket.send(
        JSON.stringify({
          type: 'error',
          message:
            err instanceof Error
              ? err.message
              : 'Falha ao iniciar exec (containers distroless/scratch podem não possuir shell).',
        }),
      );
      socket.close(1011, 'EXEC_ERROR');
    }
  });
}
