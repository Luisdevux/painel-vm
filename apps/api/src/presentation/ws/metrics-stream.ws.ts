import type { FastifyInstance } from 'fastify';
import type { MetricsCollector } from '../../application/metrics/metrics.collector.js';

const MAX_LIVE_SUBSCRIBERS = 10;

export async function registerMetricsStreamWs(
  app: FastifyInstance,
  collector: MetricsCollector,
): Promise<void> {
  app.get('/api/metrics/stream', { websocket: true }, async (socket) => {
    const sendJson = (payload: unknown) => {
      if (socket.readyState !== 1) return;
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // socket already closing
      }
    };

    if (collector.getSubscriberCount() >= MAX_LIVE_SUBSCRIBERS) {
      sendJson({ type: 'error', message: 'Limite máximo de conexões Live Metrics atingido.' });
      socket.close(1008, 'TOO_MANY_SUBSCRIBERS');
      return;
    }

    let closed = false;
    const unsubscribe = collector.subscribe((snapshot) => {
      if (closed) return;
      sendJson({ type: 'snapshot', data: snapshot });
    });

    socket.on('close', () => {
      closed = true;
      unsubscribe();
    });

    socket.on('error', () => {
      closed = true;
      unsubscribe();
    });

    try {
      const latest = await collector.getLatest();
      if (!closed) {
        sendJson({ type: 'snapshot', data: latest });
      }
    } catch {
      // próximo tick enviará snapshot
    }
  });
}
