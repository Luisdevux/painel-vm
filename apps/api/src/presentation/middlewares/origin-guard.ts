import type { FastifyRequest } from 'fastify';
import type { AppEnv } from '../../config/env.js';
import { ForbiddenError } from '../../domain/errors/app-error.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function buildAllowedOrigins(env: AppEnv): Set<string> {
  const allowed = new Set<string>([new URL(env.PUBLIC_ORIGIN).origin]);
  if (env.NODE_ENV !== 'production') {
    allowed.add('http://localhost:5173');
    allowed.add('http://127.0.0.1:5173');
    allowed.add(`http://localhost:${env.PORT}`);
    allowed.add(`http://127.0.0.1:${env.PORT}`);
  }
  return allowed;
}

/**
 * Defesa contra CSRF (mutações HTTP) e CSWSH (WebSocket hijacking).
 * Exige que o cabeçalho Origin, quando presente (ou sempre em WebSockets), pertença à allowlist.
 */
export function createOriginGuard(env: AppEnv) {
  const allowed = buildAllowedOrigins(env);

  return async function originGuard(request: FastifyRequest): Promise<void> {
    const isWsUpgrade = request.headers.upgrade?.toLowerCase() === 'websocket';
    const isMutation = MUTATING_METHODS.has(request.method.toUpperCase());

    if (!isWsUpgrade && !isMutation) return;

    const originHeader = request.headers.origin;
    if (!originHeader) {
      if (isWsUpgrade && env.NODE_ENV === 'production') {
        throw new ForbiddenError('Origin obrigatório em conexões WebSocket.');
      }
      return;
    }

    if (!allowed.has(originHeader)) {
      throw new ForbiddenError(`Origin não autorizado: ${originHeader}`);
    }
  };
}
