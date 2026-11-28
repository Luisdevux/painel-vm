import type { FastifyInstance } from 'fastify';
import {
  assertValidDockerId,
  demuxDockerLogChunk,
} from '../../domain/policies/docker-validators.js';
import type { DockerEngineClient } from '../../infrastructure/docker/docker-client.js';

export async function registerDockerLogsWs(
  app: FastifyInstance,
  deps: { client: DockerEngineClient },
): Promise<void> {
  app.get('/api/docker/logs/stream', { websocket: true }, (socket, request) => {
    if (!request.actor) {
      socket.close(1008, 'Unauthorized');
      return;
    }

    const q = request.query as { id?: string; tail?: string };
    let containerId: string;
    try {
      containerId = assertValidDockerId(q.id ?? '', 'container');
    } catch (err) {
      socket.send(
        JSON.stringify({
          type: 'error',
          message: err instanceof Error ? err.message : 'ID de container inválido.',
        }),
      );
      socket.close(1008, 'Invalid container');
      return;
    }

    if (!deps.client.hasSocketFile()) {
      socket.send(JSON.stringify({ type: 'error', message: 'Docker Engine indisponível.' }));
      socket.close(1011, 'DOCKER_UNAVAILABLE');
      return;
    }

    const tail = Math.max(10, Math.min(2000, Number.parseInt(q.tail ?? '200', 10) || 200));

    const cancel = deps.client.openLogsStream(
      containerId,
      tail,
      (buf) => {
        if (socket.readyState === 1) {
          const text = demuxDockerLogChunk(buf);
          if (text) socket.send(JSON.stringify({ type: 'log', data: text }));
        }
      },
      () => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'end' }));
          socket.close(1000, 'Stream ended');
        }
      },
      (err) => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'error', message: err.message }));
          socket.close(1011, 'Stream error');
        }
      },
    );

    socket.on('close', () => cancel());
  });
}
