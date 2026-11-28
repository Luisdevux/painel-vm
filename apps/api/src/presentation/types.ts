import type { AuthMode } from '@vmcontrol/shared';

export interface AuthenticatedActor {
  email: string;
  authMode: AuthMode;
  sudoActive: boolean;
  sudoExpiresAt: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    actor?: AuthenticatedActor;
  }
}
