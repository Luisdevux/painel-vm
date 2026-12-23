import type { FastifyInstance } from 'fastify';
import type { SystemMapService } from '../../application/map/system-map.service.js';

/** Só leitura: o mapa não devolve valor de variável, secret nem token. */
export async function registerMapRoutes(
  app: FastifyInstance,
  deps: { map: SystemMapService },
): Promise<void> {
  app.get('/api/map', async () => deps.map.getMap());
}
