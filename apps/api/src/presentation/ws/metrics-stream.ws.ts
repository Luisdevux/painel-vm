import type { FastifyInstance } from 'fastify';
import type { MetricsCollector } from '../../application/metrics/metrics.collector.js';

const MAX_LIVE_SUBSCRIBERS = 10;

export async function registerMetricsStreamWs(
  app: FastifyInstance,
  collector: MetricsCollector,
): Promise<void> {
  app.get('/api/metrics/stream', { websocket: true }, async (socket, request) => {
    if (!request.actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }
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
    let alive = true;
    const unsubscribe = collector.subscribe((snapshot) => {
      if (closed) return;
      sendJson({ type: 'snapshot', data: snapshot });
    });

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
    };

    // Heartbeat ping/pong para encerrar conexões TCP semi-abertas e liberar slots/liveTimer
    const heartbeat = setInterval(() => {
      if (closed) return;
      if (!alive) {
        cleanup();
        try {
          socket.terminate();
        } catch {
          socket.close(1001, 'Heartbeat timeout');
        }
        return;
      }
      alive = false;
      try {
        socket.ping();
      } catch {
        cleanup();
      }
    }, 25_000);
    heartbeat.unref?.();

    socket.on('pong', () => {
      alive = true;
    });
    socket.on('close', cleanup);
    socket.on('error', cleanup);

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
