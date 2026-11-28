import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

/**
 * Streaming em tempo real de logs de Pod via API oficial @kubernetes/client-node Log.
 */
export async function registerK8sLogsWs(
  app: FastifyInstance,
  deps: { provider: K8sClientProvider },
): Promise<void> {
  app.get('/api/k8s/logs/stream', { websocket: true }, async (socket, request) => {
    if (!request.actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    const q = request.query as Record<string, string | undefined>;
    let ns: string;
    let pod: string;
    let container: string;
    const tailLines = Math.max(10, Math.min(2000, Number.parseInt(q.tailLines ?? '200', 10) || 200));
    const timestamps = q.timestamps !== 'false';

    try {
      ns = assertValidK8sName(q.ns ?? '', 'namespace');
      pod = assertValidK8sName(q.pod ?? '', 'pod');
      container = q.container ? assertValidK8sName(q.container, 'container') : '';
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

    const { log, core } = deps.provider.requireClients();
    if (!container) {
      try {
        const podObj = await core.readNamespacedPod({ namespace: ns, name: pod });
        container = podObj.spec?.containers?.[0]?.name ?? '';
      } catch {
        // noop
      }
    }

    const writer = new Writable({
      write(chunk: Buffer | string, _enc, cb) {
        if (socket.readyState === 1) {
          socket.send(
            JSON.stringify({
              type: 'log',
              data: typeof chunk === 'string' ? chunk : chunk.toString('utf8'),
            }),
          );
        }
        cb();
      },
    });

    try {
      const abortController = await log.log(ns, pod, container, writer, {
        follow: true,
        tailLines,
        timestamps,
      });

      socket.send(JSON.stringify({ type: 'ready', ns, pod, container }));

      socket.on('close', () => {
        try {
          abortController.abort();
        } catch {
          // noop
        }
      });
    } catch (err) {
      socket.send(
        JSON.stringify({
          type: 'error',
          message: err instanceof Error ? err.message : 'Falha ao abrir stream de logs.',
        }),
      );
      socket.close(1011, 'LOG_STREAM_ERROR');
    }
  });
}
