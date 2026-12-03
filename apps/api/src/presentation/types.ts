import type { AuthMode } from '@vmcontrol/shared';

export interface AuthenticatedActor {
  email: string;
  authMode: AuthMode;
  isOwner: boolean;
  sudoActive: boolean;
  sudoExpiresAt: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    actor?: AuthenticatedActor;
  }
}
