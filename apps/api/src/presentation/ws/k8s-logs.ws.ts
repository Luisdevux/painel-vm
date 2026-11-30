import { Readable, Writable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

/**
 * Streaming em tempo real de logs de Pod (ou multi-pod por Workload) via API oficial @kubernetes/client-node Log.
 * Suporta `--previous` (logs do container antes de crashar) e captura AbortError no Readable interno.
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
    const mode = q.mode === 'workload' ? 'workload' : 'pod';
    const previous = q.previous === 'true';
    const rawTail = q.tailLines ?? q.tail ?? '200';
    const tailLines = Math.max(10, Math.min(2000, Number.parseInt(rawTail, 10) || 200));
    const timestamps = q.timestamps !== 'false';

    if (!deps.provider.isAvailable()) {
      sendJson({ type: 'error', message: 'K3s indisponível neste ambiente.' });
      socket.close(1011, 'K8S_UNAVAILABLE');
      return;
    }

    let closed = false;
    const abortControllers = new Set<AbortController>();
    const abortAll = () => {
      for (const ctrl of abortControllers) {
        try {
          ctrl.abort();
        } catch {
          // noop
        }
      }
      abortControllers.clear();
    };

    socket.on('close', () => {
      closed = true;
      abortAll();
    });

    const { log, core, apps } = deps.provider.requireClients();

    const attachSingleStream = async (
      ns: string,
      podName: string,
      containerName: string,
      linePrefix = '',
    ): Promise<void> => {
      const decoder = new StringDecoder('utf8');
      let partial = '';
      const emitText = (raw: string) => {
        if (closed || socket.readyState !== 1) return;
        if (!linePrefix) {
          sendJson({ type: 'log', data: raw });
          return;
        }
        const combined = partial + raw;
        const lines = combined.split(/\r?\n/);
        partial = lines.pop() ?? '';
        const prefixed = lines.map((l) => `${linePrefix}${l}`).join('\n');
        if (prefixed) sendJson({ type: 'log', data: `${prefixed}\n` });
      };

      const writer = new Writable({
        write(chunk: Buffer | string, _enc, cb) {
          const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
          if (text) emitText(text);
          cb();
        },
        final(cb) {
          const tail = decoder.end();
          if (tail) emitText(tail);
          if (linePrefix && partial && !closed && socket.readyState === 1) {
            sendJson({ type: 'log', data: `${linePrefix}${partial}\n` });
            partial = '';
          }
          cb();
        },
      });

      writer.on('error', () => {
        // Evita erro não tratado em Writable caso o cliente desconecte abruptamente
      });

      let streamDoneCount = 0;
      writer.on('pipe', (src: Readable) => {
        src.on('error', (err: Error) => {
          if (closed || err.name === 'AbortError') return;
          sendJson({
            type: 'error',
            message: `${linePrefix}${err.message || 'Erro na transmissão de logs do Pod.'}`,
          });
          if (!linePrefix && socket.readyState === 1) {
            socket.close(1011, 'LOG_STREAM_ERROR');
          }
        });
        src.on('end', () => {
          streamDoneCount += 1;
          if (!linePrefix && !closed && socket.readyState === 1 && streamDoneCount === 1) {
            sendJson({ type: 'end' });
            socket.close(1000, 'Stream ended');
          }
        });
      });

      const controller = await log.log(ns, podName, containerName, writer, {
        follow: !previous,
        previous,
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

      abortControllers.add(controller);
    };

    if (mode === 'workload') {
      let ns: string;
      let workloadName: string;
      const kind = q.kind ?? 'deployment';
      try {
        ns = assertValidK8sName(q.ns ?? '', 'namespace');
        workloadName = assertValidK8sName(q.name ?? '', 'workload');
      } catch (err) {
        sendJson({ type: 'error', message: err instanceof Error ? err.message : 'Parâmetros inválidos.' });
        socket.close(1008, 'Invalid params');
        return;
      }

      try {
        let matchLabels: Record<string, string> = {};
        if (kind === 'deployment') {
          const dep = await apps.readNamespacedDeployment({ namespace: ns, name: workloadName });
          matchLabels = dep.spec?.selector?.matchLabels ?? {};
        } else if (kind === 'statefulset') {
          const sts = await apps.readNamespacedStatefulSet({ namespace: ns, name: workloadName });
          matchLabels = sts.spec?.selector?.matchLabels ?? {};
        } else if (kind === 'daemonset') {
          const ds = await apps.readNamespacedDaemonSet({ namespace: ns, name: workloadName });
          matchLabels = ds.spec?.selector?.matchLabels ?? {};
        }

        const labelSelector = Object.entries(matchLabels)
          .map(([k, v]) => `${k}=${v}`)
          .join(',');
        const podsRes = await core.listNamespacedPod({
          namespace: ns,
          ...(labelSelector ? { labelSelector } : {}),
        });
        const matchingPods = (podsRes.items ?? [])
          .filter((p) => {
            if (labelSelector) return true;
            return (p.metadata?.name ?? '').startsWith(`${workloadName}-`);
          })
          .slice(0, 8);

        if (matchingPods.length === 0) {
          sendJson({ type: 'error', message: `Nenhum pod encontrado para ${kind}/${workloadName}.` });
          socket.close(1000, 'NO_PODS');
          return;
        }

        sendJson({
          type: 'ready',
          ns,
          workload: workloadName,
          pods: matchingPods.map((p) => p.metadata?.name ?? ''),
        });

        await Promise.all(
          matchingPods.map(async (p) => {
            const podName = p.metadata?.name ?? '';
            const containerName = p.spec?.containers?.[0]?.name ?? '';
            if (!podName) return;
            try {
              await attachSingleStream(ns, podName, containerName, `[${podName}] `);
            } catch (err) {
              sendJson({
                type: 'log',
                data: `[${podName}] (indisponível: ${err instanceof Error ? err.message : 'erro'})\n`,
              });
            }
          }),
        );
      } catch (err) {
        if (!closed) {
          sendJson({
            type: 'error',
            message: err instanceof Error ? err.message : 'Falha ao abrir logs multi-pod.',
          });
          if (socket.readyState === 1) socket.close(1011, 'LOG_STREAM_ERROR');
        }
      }
      return;
    }

    // Modo single Pod
    let ns: string;
    let pod: string;
    let container: string;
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

    if (!container) {
      try {
        const podObj = await core.readNamespacedPod({ namespace: ns, name: pod });
        container = podObj.spec?.containers?.[0]?.name ?? '';
      } catch {
        // noop
      }
    }

    if (closed || socket.readyState !== 1) return;

    try {
      await attachSingleStream(ns, pod, container);
      if (!closed) {
        sendJson({ type: 'ready', ns, pod, container, previous });
      }
    } catch (err) {
      if (closed) return;
      sendJson({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : previous
              ? 'Nenhum log anterior (--previous) encontrado para este container.'
              : 'Falha ao abrir stream de logs.',
      });
      if (socket.readyState === 1) {
        socket.close(1011, 'LOG_STREAM_ERROR');
      }
    }
  });
}
