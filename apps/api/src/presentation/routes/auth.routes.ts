import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AddAllowedEmailBodySchema,
  AllowedEmailsResponseSchema,
  AuthSessionSchema,
  ChangePinBodySchema,
  ResetUserPinResponseSchema,
  SetupPinBodySchema,
  SudoStatusSchema,
  UnlockSudoBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { AllowedEmailsService } from '../../application/auth/allowed-emails.service.js';
import { SUDO_COOKIE_NAME, type SudoPinService } from '../../application/auth/sudo-pin.service.js';
import type { AppEnv } from '../../config/env.js';
import { NotFoundError } from '../../domain/errors/app-error.js';
import {
  requireOwnerMiddleware,
  requireSudoMiddleware,
} from '../middlewares/auth.middleware.js';

export interface AuthRoutesDeps {
  env: AppEnv;
  sudoPin: SudoPinService;
  allowedEmails: AllowedEmailsService;
  audit: AuditService;
}

const EmailParamSchema = z.object({
  email: z.string().trim().toLowerCase().email('Endereço de e-mail inválido.'),
});

export async function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const cookieOpts = {
    httpOnly: true,
    secure: deps.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
  };

  const pinLookup = (email: string) => deps.sudoPin.getUserPinSummarySync(email);

  typed.get(
    '/api/auth/session',
    {
      schema: { response: { 200: AuthSessionSchema } },
    },
    async (request) => {
      const actor = request.actor!;
      const pinSummary = await deps.sudoPin.getUserPinSummary(actor.email);
      return {
        authenticated: true,
        email: actor.email,
        authMode: actor.authMode,
        isOwner: actor.isOwner,
        pinConfigured: pinSummary.pinConfigured,
        pinResetRequired: pinSummary.pinResetRequired,
        pinUpdatedAt: pinSummary.pinUpdatedAt,
        sudoActive: actor.sudoActive,
        sudoExpiresAt: actor.sudoExpiresAt,
        sudoTtlSeconds: deps.sudoPin.getEffectiveTtlSeconds(),
      };
    },
  );

  const pinRateLimit = {
    rateLimit: {
      max: deps.env.NODE_ENV === 'test' ? 100 : 15,
      timeWindow: '1 minute',
    },
  };

  typed.post(
    '/api/auth/pin/setup',
    {
      config: pinRateLimit,
      schema: { body: SetupPinBodySchema },
    },
    async (request) => {
      const actor = request.actor!;
      await deps.sudoPin.setupInitialPin(actor.email, request.body.pin);
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.pin.setup',
        resource: 'auth',
        target: actor.email,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/auth/pin/change',
    {
      config: pinRateLimit,
      schema: { body: ChangePinBodySchema },
    },
    async (request, reply) => {
      const actor = request.actor!;
      try {
        await deps.sudoPin.changePin(actor.email, request.body.currentPin, request.body.newPin);
        reply.clearCookie(SUDO_COOKIE_NAME, cookieOpts);
        await deps.audit.record({
          actorEmail: actor.email,
          action: 'auth.pin.change',
          resource: 'auth',
          target: actor.email,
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
          target: actor.email,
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
      config: pinRateLimit,
      schema: {
        body: UnlockSudoBodySchema,
        response: { 200: SudoStatusSchema },
      },
    },
    async (request, reply) => {
      const actor = request.actor!;
      try {
        const { token, status } = await deps.sudoPin.unlock(actor.email, request.body.pin);
        reply.setCookie(SUDO_COOKIE_NAME, token, {
          ...cookieOpts,
          maxAge: status.ttlSeconds,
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

  typed.get(
    '/api/auth/allowed-emails',
    {
      schema: { response: { 200: AllowedEmailsResponseSchema } },
    },
    async () => {
      await deps.sudoPin.syncFromStorage(false);
      return deps.allowedEmails.list(pinLookup);
    },
  );

  typed.post(
    '/api/auth/allowed-emails',
    {
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
      schema: {
        body: AddAllowedEmailBodySchema,
        response: { 200: AllowedEmailsResponseSchema },
      },
    },
    async (request) => {
      const actor = request.actor!;
      await deps.sudoPin.syncFromStorage(false);
      const updated = await deps.allowedEmails.add(request.body.email, actor.email, pinLookup);
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.allowed_emails.add',
        resource: 'auth',
        target: request.body.email,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.delete(
    '/api/auth/allowed-emails/:email',
    {
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
      schema: {
        params: EmailParamSchema,
        response: { 200: AllowedEmailsResponseSchema },
      },
    },
    async (request) => {
      const actor = request.actor!;
      const { email } = request.params;
      await deps.sudoPin.syncFromStorage(false);
      const updated = await deps.allowedEmails.remove(email, actor.email, pinLookup);
      await deps.sudoPin.removeUserPin(email);
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.allowed_emails.remove',
        resource: 'auth',
        target: email,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.post(
    '/api/auth/allowed-emails/:email/reset-pin',
    {
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
      schema: {
        params: EmailParamSchema,
        response: { 200: ResetUserPinResponseSchema },
      },
    },
    async (request, reply) => {
      const actor = request.actor!;
      const { email } = request.params;
      const list = await deps.allowedEmails.list(pinLookup);
      if (list.restrictionActive && !list.emails.some((entry) => entry.email === email)) {
        throw new NotFoundError(`E-mail ${email} não encontrado na lista de usuários autorizados.`);
      }
      await deps.sudoPin.resetUserPin(email, actor.email);
      if (email === actor.email.toLowerCase()) {
        reply.clearCookie(SUDO_COOKIE_NAME, cookieOpts);
      }
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.pin.reset',
        resource: 'auth',
        target: email,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true, email };
    },
  );
}
