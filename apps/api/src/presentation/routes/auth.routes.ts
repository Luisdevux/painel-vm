import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  AuthSessionSchema,
  ChangePinBodySchema,
  SetupPinBodySchema,
  SudoStatusSchema,
  UnlockSudoBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import { SUDO_COOKIE_NAME, type SudoPinService } from '../../application/auth/sudo-pin.service.js';
import type { AppEnv } from '../../config/env.js';

export interface AuthRoutesDeps {
  env: AppEnv;
  sudoPin: SudoPinService;
  audit: AuditService;
}

export async function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const cookieOpts = {
    httpOnly: true,
    secure: deps.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
  };

  typed.get(
    '/api/auth/session',
    {
      schema: { response: { 200: AuthSessionSchema } },
    },
    async (request) => {
      const actor = request.actor!;
      const pinConfigured = await deps.sudoPin.isPinConfigured();
      return {
        authenticated: true,
        email: actor.email,
        authMode: actor.authMode,
        pinConfigured,
        sudoActive: actor.sudoActive,
        sudoExpiresAt: actor.sudoExpiresAt,
      };
    },
  );

  typed.post(
    '/api/auth/pin/setup',
    {
      schema: { body: SetupPinBodySchema },
    },
    async (request) => {
      const actor = request.actor!;
      await deps.sudoPin.setupInitialPin(request.body.pin);
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.pin.setup',
        resource: 'auth',
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/auth/pin/change',
    {
      schema: { body: ChangePinBodySchema },
    },
    async (request, reply) => {
      const actor = request.actor!;
      const actorKey = `${actor.email}:${request.ip}`;
      try {
        await deps.sudoPin.changePin(actorKey, request.body.currentPin, request.body.newPin);
        reply.clearCookie(SUDO_COOKIE_NAME, cookieOpts);
        await deps.audit.record({
          actorEmail: actor.email,
          action: 'auth.pin.change',
          resource: 'auth',
          elevated: true,
          status: 'success',
          ip: request.ip,
        });
        return { ok: true };
      } catch (err) {
        await deps.audit.record({
          actorEmail: actor.email,
          action: 'auth.pin.change',
          resource: 'auth',
          status: 'denied',
          ip: request.ip,
        });
        throw err;
      }
    },
  );

  typed.post(
    '/api/auth/sudo/unlock',
    {
      schema: {
        body: UnlockSudoBodySchema,
        response: { 200: SudoStatusSchema },
      },
    },
    async (request, reply) => {
      const actor = request.actor!;
      const actorKey = `${actor.email}:${request.ip}`;
      try {
        const { token, status } = await deps.sudoPin.unlock(actorKey, actor.email, request.body.pin);
        reply.setCookie(SUDO_COOKIE_NAME, token, {
          ...cookieOpts,
          maxAge: deps.env.SUDO_TTL_SECONDS,
        });
        await deps.audit.record({
          actorEmail: actor.email,
          action: 'auth.sudo.unlock',
          resource: 'auth',
          elevated: true,
          status: 'success',
          ip: request.ip,
        });
        return status;
      } catch (err) {
        await deps.audit.record({
          actorEmail: actor.email,
          action: 'auth.sudo.unlock',
          resource: 'auth',
          status: 'denied',
          ip: request.ip,
        });
        throw err;
      }
    },
  );

  typed.post(
    '/api/auth/sudo/lock',
    {
      schema: { response: { 200: SudoStatusSchema } },
    },
    async (request, reply) => {
      const actor = request.actor!;
      reply.clearCookie(SUDO_COOKIE_NAME, cookieOpts);
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.sudo.lock',
        resource: 'auth',
        status: 'success',
        ip: request.ip,
      });
      return { active: false, expiresAt: null, ttlSeconds: 0 };
    },
  );
}
