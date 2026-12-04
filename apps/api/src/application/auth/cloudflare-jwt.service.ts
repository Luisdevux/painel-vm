import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ForbiddenError, UnauthorizedError } from '../../domain/errors/app-error.js';

export interface CloudflareIdentity {
  email: string;
  sub: string;
  issuer: string;
}

export interface CloudflareJwtConfig {
  teamDomain: string;
  audience: string;
  allowedEmails: readonly string[];
  isEmailAllowed?: (email: string) => Promise<boolean> | boolean;
  keyResolver?: JWTVerifyGetKey;
}

/**
 * Valida tokens JWT RS256 emitidos pelo Cloudflare Zero Trust Access
 * (header Cf-Access-Jwt-Assertion ou cookie CF_Authorization) usando o JWKS oficial.
 */
export class CloudflareJwtService {
  private readonly issuer: string;
  private readonly audience: string;
  private readonly allowedEmails: Set<string>;
  private readonly isEmailAllowedFn?: (email: string) => Promise<boolean> | boolean;
  private readonly jwks: JWTVerifyGetKey | null;

  constructor(config: CloudflareJwtConfig) {
    this.issuer = config.teamDomain.trim().replace(/\/+$/, '');
    this.audience = config.audience.trim();
    this.allowedEmails = new Set(config.allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean));
    this.isEmailAllowedFn = config.isEmailAllowed;
    if (config.keyResolver) {
      this.jwks = config.keyResolver;
    } else if (this.issuer) {
      try {
        this.jwks = createRemoteJWKSet(new URL(`${this.issuer}/cdn-cgi/access/certs`), {
          cooldownDuration: 30_000,
          cacheMaxAge: 10 * 60 * 1000,
        });
      } catch {
        this.jwks = null;
      }
    } else {
      this.jwks = null;
    }
  }

  async verify(token: string | undefined): Promise<CloudflareIdentity> {
    if (!token || !token.trim()) {
      throw new UnauthorizedError('Token Cloudflare Access ausente.');
    }
    if (!this.audience || !this.jwks || !this.issuer) {
      throw new UnauthorizedError('CF_ACCESS_AUD ou CF_ACCESS_TEAM_DOMAIN não configurado no servidor.');
    }

    let payload;
    try {
      const result = await jwtVerify(token.trim(), this.jwks, {
        issuer: this.issuer,
        audience: this.audience,
        algorithms: ['RS256'],
      });
      payload = result.payload;
    } catch {
      throw new UnauthorizedError('Token Cloudflare Access inválido ou expirado.');
    }

    const emailRaw = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (!emailRaw) {
      throw new UnauthorizedError('Token Cloudflare Access sem claim de e-mail.');
    }

    const allowed = this.isEmailAllowedFn
      ? await this.isEmailAllowedFn(emailRaw)
      : this.allowedEmails.size === 0 || this.allowedEmails.has(emailRaw);

    if (!allowed) {
      throw new ForbiddenError(`Usuário ${emailRaw} não está autorizado na whitelist do painel.`);
    }

    return {
      email: emailRaw,
      sub: typeof payload.sub === 'string' ? payload.sub : emailRaw,
      issuer: this.issuer,
    };
  }
}
