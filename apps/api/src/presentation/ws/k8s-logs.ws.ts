import { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

/**
 * Streaming em tempo real de logs de Pod via API oficial @kubernetes/client-node Log.
 * Captura erros/AbortError no Readable interno (pipe) para evitar crash do processo ao fechar WS.
 */
export async function registerK8sLogsWs(
  app: FastifyInstance,
  deps: { provider: K8sClientProvider },
): Promise<void> {
  app.get('/api/k8s/logs/stream', { websocket: true }, async (socket, request) => {
    const sendJson = (payload: Record<string, unknown>) => {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(payload));
      }
    };

    if (!request.actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    const q = request.query as Record<string, string | undefined>;
    let ns: string;
    let pod: string;
    let container: string;
    const rawTail = q.tailLines ?? q.tail ?? '200';
    const tailLines = Math.max(10, Math.min(2000, Number.parseInt(rawTail, 10) || 200));
    const timestamps = q.timestamps !== 'false';

    try {
      ns = assertValidK8sName(q.ns ?? '', 'namespace');
      pod = assertValidK8sName(q.pod ?? '', 'pod');
      container = q.container ? assertValidK8sName(q.container, 'container') : '';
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
    let abortController: AbortController | null = null;
    const abortStream = () => {
      if (!abortController) return;
      const ctrl = abortController;
      abortController = null;
      try {
        ctrl.abort();
      } catch {
        // noop
      }
    };

    socket.on('close', () => {
      closed = true;
      abortStream();
    });

    const { log, core } = deps.provider.requireClients();
    if (!container) {
      try {
        const podObj = await core.readNamespacedPod({ namespace: ns, name: pod });
        container = podObj.spec?.containers?.[0]?.name ?? '';
      } catch {
        // noop
      }
    }

    if (closed || socket.readyState !== 1) return;

    const decoder = new StringDecoder('utf8');
    const writer = new Writable({
      write(chunk: Buffer | string, _enc, cb) {
        if (!closed && socket.readyState === 1) {
          const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
          if (text) {
            sendJson({ type: 'log', data: text });
          }
        }
        cb();
      },
      final(cb) {
        const tailText = decoder.end();
        if (tailText && !closed && socket.readyState === 1) {
          sendJson({ type: 'log', data: tailText });
        }
        cb();
      },
    });

    writer.on('error', () => {
      // Evita erro não tratado em Writable caso o cliente desconecte abruptamente
    });

    // @kubernetes/client-node v2 faz Readable.fromWeb(response.body).pipe(writer) sem listener 'error'.
    // Ao interceptar o evento 'pipe', garantimos tratamento de AbortError e fechamento gracioso.
    writer.on('pipe', (src: Readable) => {
      src.on('error', (err: Error) => {
        if (closed || err.name === 'AbortError') return;
        sendJson({
          type: 'error',
          message: err.message || 'Erro na transmissão de logs do Pod.',
        });
        if (socket.readyState === 1) {
          socket.close(1011, 'LOG_STREAM_ERROR');
        }
      });

      src.on('end', () => {
        if (!closed && socket.readyState === 1) {
          sendJson({ type: 'end' });
          socket.close(1000, 'Stream ended');
        }
      });
    });

    try {
      const controller = await log.log(ns, pod, container, writer, {
        follow: true,
        tailLines,
        timestamps,
      });

      if (closed || socket.readyState !== 1) {
        try {
          controller.abort();
        } catch {
          // noop
        }
        return;
      }

      abortController = controller;
      sendJson({ type: 'ready', ns, pod, container });
    } catch (err) {
      if (closed) return;
      sendJson({
        type: 'error',
        message: err instanceof Error ? err.message : 'Falha ao abrir stream de logs.',
      });
      if (socket.readyState === 1) {
        socket.close(1011, 'LOG_STREAM_ERROR');
      }
    }
  });
}
