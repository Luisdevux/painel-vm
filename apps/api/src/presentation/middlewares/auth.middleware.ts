import type { FastifyRequest } from 'fastify';
import type { AuthMode } from '@vmcontrol/shared';
import type { AllowedEmailsService } from '../../application/auth/allowed-emails.service.js';
import type { CloudflareJwtService } from '../../application/auth/cloudflare-jwt.service.js';
import {
  LOCAL_SESSION_COOKIE_NAME,
  type LocalAuthService,
} from '../../application/auth/local-auth.service.js';
import { SUDO_COOKIE_NAME, type SudoPinService } from '../../application/auth/sudo-pin.service.js';
import type { AppEnv } from '../../config/env.js';
import {
  ForbiddenError,
  SudoRequiredError,
  UnauthorizedError,
} from '../../domain/errors/app-error.js';

export function createAuthMiddleware(
  env: AppEnv,
  cfJwt: CloudflareJwtService,
  sudoPin: SudoPinService,
  allowedEmails: AllowedEmailsService,
  localAuth?: LocalAuthService,
) {
  return async function authenticateRequest(request: FastifyRequest): Promise<void> {
    let email: string;
    let authMode: AuthMode;

    if (env.NODE_ENV !== 'production' && env.DEV_AUTH_BYPASS) {
      email = env.DEV_USER_EMAIL.toLowerCase();
      authMode = 'dev';
    } else if (env.AUTH_MODE === 'local' && localAuth) {
      const sessionCookie = request.cookies?.[LOCAL_SESSION_COOKIE_NAME];
      const verified = await localAuth.verifySessionCookie(sessionCookie);
      const allowed = await allowedEmails.isEmailAllowed(verified.email);
      if (!allowed) {
        throw new ForbiddenError(`Usuário ${verified.email} não está autorizado na whitelist do painel.`);
      }
      email = verified.email;
      authMode = 'local';
    } else {
      const headerToken = request.headers['cf-access-jwt-assertion'];
      const cookieToken = request.cookies?.CF_Authorization;
      const rawToken = typeof headerToken === 'string' ? headerToken : cookieToken;
      const identity = await cfJwt.verify(rawToken);
      email = identity.email;
      authMode = 'cloudflare';
    }

    const sudoCookie = request.cookies?.[SUDO_COOKIE_NAME];
    const sudo = await sudoPin.verifySudoCookieAsync(sudoCookie, email);

    request.actor = {
      email,
      authMode,
      isOwner: allowedEmails.isOwner(email),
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

export async function requireOwnerMiddleware(request: FastifyRequest): Promise<void> {
  if (!request.actor) {
    throw new UnauthorizedError();
  }
  if (!request.actor.isOwner) {
    throw new ForbiddenError('Apenas o administrador principal (Owner) pode executar esta ação.');
  }
}
