import type { FastifyRequest } from 'fastify';
import type { CloudflareJwtService } from '../../application/auth/cloudflare-jwt.service.js';
import { SUDO_COOKIE_NAME, type SudoPinService } from '../../application/auth/sudo-pin.service.js';
import type { AppEnv } from '../../config/env.js';
import { SudoRequiredError, UnauthorizedError } from '../../domain/errors/app-error.js';

export function createAuthMiddleware(
  env: AppEnv,
  cfJwt: CloudflareJwtService,
  sudoPin: SudoPinService,
) {
  return async function authenticateRequest(request: FastifyRequest): Promise<void> {
    let email: string;
    let authMode: 'cloudflare' | 'dev';

    if (env.NODE_ENV !== 'production' && env.DEV_AUTH_BYPASS) {
      email = env.DEV_USER_EMAIL.toLowerCase();
      authMode = 'dev';
    } else {
      const headerToken = request.headers['cf-access-jwt-assertion'];
      const cookieToken = request.cookies?.CF_Authorization;
      const rawToken = typeof headerToken === 'string' ? headerToken : cookieToken;
      const identity = await cfJwt.verify(rawToken);
      email = identity.email;
      authMode = 'cloudflare';
    }

    const sudoCookie = request.cookies?.[SUDO_COOKIE_NAME];
    const sudo = sudoPin.verifySudoCookie(sudoCookie, email);

    request.actor = {
      email,
      authMode,
      sudoActive: sudo.active,
      sudoExpiresAt: sudo.expiresAt,
    };
  };
}

export async function requireSudoMiddleware(request: FastifyRequest): Promise<void> {
  if (!request.actor) {
    throw new UnauthorizedError();
  }
  if (!request.actor.sudoActive) {
    throw new SudoRequiredError();
  }
}
