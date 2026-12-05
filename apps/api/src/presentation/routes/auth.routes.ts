import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AddAllowedEmailBodySchema,
  AllowedEmailsResponseSchema,
  AuthSessionSchema,
  ChangePinBodySchema,
  CloudflareAccessSyncResultSchema,
  LocalAuthChangePasswordBodySchema,
  LocalAuthLoginBodySchema,
  LocalAuthSetupBodySchema,
  LocalAuthSetUserPasswordBodySchema,
  LocalAuthStatusResponseSchema,
  ResetUserPinResponseSchema,
  SetupPinBodySchema,
  SudoStatusSchema,
  UnlockSudoBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { AllowedEmailsService } from '../../application/auth/allowed-emails.service.js';
import {
  LOCAL_SESSION_COOKIE_NAME,
  type LocalAuthService,
} from '../../application/auth/local-auth.service.js';
import { SUDO_COOKIE_NAME, type SudoPinService } from '../../application/auth/sudo-pin.service.js';
import type { CloudflareApiService } from '../../application/monitoring/cloudflare-api.service.js';
import type { AppEnv } from '../../config/env.js';
import { ForbiddenError, NotFoundError } from '../../domain/errors/app-error.js';
import {
  requireOwnerMiddleware,
  requireSudoMiddleware,
} from '../middlewares/auth.middleware.js';

export interface AuthRoutesDeps {
  env: AppEnv;
  sudoPin: SudoPinService;
  allowedEmails: AllowedEmailsService;
  localAuth: LocalAuthService;
  cloudflareApi?: CloudflareApiService;
  audit: AuditService;
}

function getCookieSecurityFlag(env: AppEnv): boolean {
  return env.NODE_ENV === 'production' && env.PUBLIC_ORIGIN.startsWith('https://');
}

/**
 * Endpoints públicos para autenticação opcional (AUTH_MODE=local).
 * Em AUTH_MODE=cloudflare, setup/login retornam 403 e status apenas informa o modo ativo.
 */
export async function registerPublicAuthRoutes(
  app: FastifyInstance,
  deps: AuthRoutesDeps,
): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const secure = getCookieSecurityFlag(deps.env);
  const sessionCookieOpts = {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
  };
  const sudoCookieOpts = {
    httpOnly: true,
    secure,
    sameSite: 'strict' as const,
    path: '/',
  };

  const loginRateLimit = {
    rateLimit: {
      max: deps.env.NODE_ENV === 'test' ? 100 : 12,
      timeWindow: '1 minute',
    },
  };

  typed.get(
    '/api/auth/local/status',
    {
      schema: { response: { 200: LocalAuthStatusResponseSchema } },
    },
    async (request) => {
      if (deps.env.NODE_ENV !== 'production' && deps.env.DEV_AUTH_BYPASS) {
        return {
          authMode: 'dev' as const,
          setupRequired: false,
          authenticated: true,
          email: deps.env.DEV_USER_EMAIL.toLowerCase(),
        };
      }
      if (deps.env.AUTH_MODE !== 'local') {
        return {
          authMode: 'cloudflare' as const,
          setupRequired: false,
          authenticated: false,
          email: null,
        };
      }

      const setupRequired = await deps.localAuth.isSetupRequired();
      if (setupRequired) {
        return {
          authMode: 'local' as const,
          setupRequired: true,
          authenticated: false,
          email: null,
        };
      }

      try {
        const verified = await deps.localAuth.verifySessionCookie(
          request.cookies?.[LOCAL_SESSION_COOKIE_NAME],
        );
        const allowed = await deps.allowedEmails.isEmailAllowed(verified.email);
        if (allowed) {
          return {
            authMode: 'local' as const,
            setupRequired: false,
            authenticated: true,
            email: verified.email,
          };
        }
      } catch {
        // Não autenticado
      }

      return {
        authMode: 'local' as const,
        setupRequired: false,
        authenticated: false,
        email: null,
      };
    },
  );

  typed.post(
    '/api/auth/local/setup',
    {
      config: loginRateLimit,
      schema: { body: LocalAuthSetupBodySchema },
    },
    async (request, reply) => {
      if (deps.env.AUTH_MODE !== 'local') {
        throw new ForbiddenError('Autenticação local não está habilitada neste servidor (AUTH_MODE != local).');
      }
      const { email, token, maxAge } = await deps.localAuth.setupInitialOwner(
        request.body.email,
        request.body.password,
      );
      await deps.allowedEmails.ensureEmailRegistered(email);
      reply.setCookie(LOCAL_SESSION_COOKIE_NAME, token, {
        ...sessionCookieOpts,
        maxAge,
      });
      await deps.audit.record({
        actorEmail: email,
        action: 'auth.local.setup',
        resource: 'auth',
        target: email,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true, email };
    },
  );

  typed.post(
    '/api/auth/local/login',
    {
      config: loginRateLimit,
      schema: { body: LocalAuthLoginBodySchema },
    },
    async (request, reply) => {
      if (deps.env.AUTH_MODE !== 'local') {
        throw new ForbiddenError('Autenticação local não está habilitada neste servidor (AUTH_MODE != local).');
      }
      try {
        const { email, token, maxAge } = await deps.localAuth.login(
          request.body.email,
          request.body.password,
          request.ip,
        );
        const allowed = await deps.allowedEmails.isEmailAllowed(email);
        if (!allowed) {
          throw new ForbiddenError(`Usuário ${email} não está autorizado na whitelist do painel.`);
        }
        reply.setCookie(LOCAL_SESSION_COOKIE_NAME, token, {
          ...sessionCookieOpts,
          maxAge,
        });
        await deps.audit.record({
          actorEmail: email,
          action: 'auth.local.login',
          resource: 'auth',
          target: email,
          status: 'success',
          ip: request.ip,
        });
        return { ok: true, email };
      } catch (err) {
        await deps.audit.record({
          actorEmail: request.body.email.trim().toLowerCase() || 'anonymous',
          action: 'auth.local.login',
          resource: 'auth',
          target: request.body.email.trim().toLowerCase(),
          status: 'denied',
          ip: request.ip,
        });
        throw err;
      }
    },
  );

  typed.post('/api/auth/local/logout', async (request, reply) => {
    const cookieVal = request.cookies?.[LOCAL_SESSION_COOKIE_NAME];
    if (deps.env.AUTH_MODE === 'local' && cookieVal) {
      try {
        const verified = await deps.localAuth.verifySessionCookie(cookieVal);
        await deps.localAuth.revokeSessions(verified.email);
        await deps.audit.record({
          actorEmail: verified.email,
          action: 'auth.local.logout',
          resource: 'auth',
          target: verified.email,
          status: 'success',
          ip: request.ip,
        });
      } catch {
        // Cookie já inválido/expirado
      }
    }
    reply.clearCookie(LOCAL_SESSION_COOKIE_NAME, sessionCookieOpts);
    reply.clearCookie(SUDO_COOKIE_NAME, sudoCookieOpts);
    return { ok: true };
  });
}

const EmailParamSchema = z.object({
  email: z.string().trim().toLowerCase().email('Endereço de e-mail inválido.'),
});

export async function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();
  const secure = getCookieSecurityFlag(deps.env);
  const cookieOpts = {
    httpOnly: true,
    secure,
    sameSite: 'strict' as const,
    path: '/',
  };
  const sessionCookieOpts = {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
  };

  const pinLookup = (email: string) => ({
    ...deps.sudoPin.getUserPinSummarySync(email),
    hasLocalPassword: deps.localAuth.hasPasswordSync(email),
  });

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
      await deps.localAuth.syncFromStorage(false);
      const list = await deps.allowedEmails.list(pinLookup);
      const cloudflareSync =
        deps.env.AUTH_MODE === 'cloudflare' && deps.cloudflareApi
          ? await deps.cloudflareApi
              .getPanelAccessSyncStatus(deps.env.CF_ACCESS_AUD, deps.env.PUBLIC_ORIGIN)
              .catch(() => undefined)
          : undefined;
      return {
        ...list,
        ...(cloudflareSync ? { cloudflareSync } : {}),
      };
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
      const lastCloudflareSync =
        request.body.syncCloudflareAccess &&
        deps.env.AUTH_MODE === 'cloudflare' &&
        deps.cloudflareApi
          ? await deps.cloudflareApi.syncPanelAccessEmails({
              panelAud: deps.env.CF_ACCESS_AUD,
              publicOrigin: deps.env.PUBLIC_ORIGIN,
              addEmail: request.body.email,
            })
          : undefined;
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.allowed_emails.add',
        resource: 'auth',
        target: request.body.email,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: lastCloudflareSync ? { cloudflareSynced: lastCloudflareSync.synced } : undefined,
      });
      return {
        ...updated,
        ...(lastCloudflareSync ? { lastCloudflareSync } : {}),
      };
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
      await deps.localAuth.removeUser(email);
      const lastCloudflareSync =
        deps.env.AUTH_MODE === 'cloudflare' && deps.cloudflareApi
          ? await deps.cloudflareApi.syncPanelAccessEmails({
              panelAud: deps.env.CF_ACCESS_AUD,
              publicOrigin: deps.env.PUBLIC_ORIGIN,
              removeEmail: email,
            })
          : undefined;
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.allowed_emails.remove',
        resource: 'auth',
        target: email,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: lastCloudflareSync ? { cloudflareSynced: lastCloudflareSync.synced } : undefined,
      });
      return {
        ...updated,
        ...(lastCloudflareSync ? { lastCloudflareSync } : {}),
      };
    },
  );

  typed.post(
    '/api/auth/allowed-emails/sync-cloudflare',
    {
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
      schema: {
        response: { 200: CloudflareAccessSyncResultSchema },
      },
    },
    async (request) => {
      const actor = request.actor!;
      if (!deps.cloudflareApi) {
        return {
          attempted: false,
          synced: false,
          appName: null,
          policyName: null,
          message: 'API da Cloudflare indisponível.',
        };
      }
      const list = await deps.allowedEmails.list(pinLookup);
      const allEmails = list.emails.map((e) => e.email);
      const result = await deps.cloudflareApi.syncPanelAccessEmails({
        panelAud: deps.env.CF_ACCESS_AUD,
        publicOrigin: deps.env.PUBLIC_ORIGIN,
        mergeEmails: allEmails,
      });
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.allowed_emails.sync_cloudflare',
        resource: 'cloudflare-access',
        target: result.appName ?? 'panel-access',
        elevated: true,
        status: result.synced ? 'success' : 'error',
        ip: request.ip,
        metadata: { count: allEmails.length, message: result.message },
      });
      return result;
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

  typed.post(
    '/api/auth/local/change-password',
    {
      config: pinRateLimit,
      schema: { body: LocalAuthChangePasswordBodySchema },
    },
    async (request, reply) => {
      if (deps.env.AUTH_MODE !== 'local') {
        throw new ForbiddenError('Alteração de senha local disponível apenas quando AUTH_MODE=local.');
      }
      const actor = request.actor!;
      const { token, maxAge } = await deps.localAuth.changeOwnPassword(
        actor.email,
        request.body.currentPassword,
        request.body.newPassword,
      );
      reply.setCookie(LOCAL_SESSION_COOKIE_NAME, token, {
        ...sessionCookieOpts,
        maxAge,
      });
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.local.change_password',
        resource: 'auth',
        target: actor.email,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/auth/allowed-emails/:email/set-password',
    {
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
      schema: {
        params: EmailParamSchema,
        body: LocalAuthSetUserPasswordBodySchema,
      },
    },
    async (request) => {
      if (deps.env.AUTH_MODE !== 'local') {
        throw new ForbiddenError('Definição de senha local disponível apenas quando AUTH_MODE=local.');
      }
      const actor = request.actor!;
      const { email } = request.params;
      const list = await deps.allowedEmails.list(pinLookup);
      if (list.restrictionActive && !list.emails.some((entry) => entry.email === email)) {
        throw new NotFoundError(`E-mail ${email} não encontrado na lista de usuários autorizados.`);
      }
      await deps.localAuth.setUserPassword(email, request.body.password);
      await deps.audit.record({
        actorEmail: actor.email,
        action: 'auth.local.set_user_password',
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
