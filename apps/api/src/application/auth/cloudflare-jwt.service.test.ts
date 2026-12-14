import { generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError, UnauthorizedError } from '../../domain/errors/app-error.js';
import { CloudflareJwtService } from './cloudflare-jwt.service.js';

type GeneratedKeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

describe('CloudflareJwtService', () => {
  const TEAM_DOMAIN = 'https://luisfelipevm.cloudflareaccess.com';
  const AUDIENCE = 'test-aud-tag-123456';
  let privateKey: GeneratedKeyPair['privateKey'];
  let publicKey: GeneratedKeyPair['publicKey'];

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256');
    privateKey = pair.privateKey;
    publicKey = pair.publicKey;
  });

  async function signToken(claims: Record<string, unknown>, exp = '5m') {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(TEAM_DOMAIN)
      .setAudience(AUDIENCE)
      .setSubject('user-1')
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(privateKey);
  }

  it('valida token RS256 legítimo e extrai e-mail normalizado', async () => {
    const service = new CloudflareJwtService({
      teamDomain: TEAM_DOMAIN,
      audience: AUDIENCE,
      allowedEmails: ['luis@example.com'],
      keyResolver: async () => publicKey,
    });

    const jwt = await signToken({ email: 'Luis@Example.com' });
    const identity = await service.verify(jwt);
    expect(identity.email).toBe('luis@example.com');
  });

  it('rejeita token com audience diferente', async () => {
    const service = new CloudflareJwtService({
      teamDomain: TEAM_DOMAIN,
      audience: 'expected-other-aud',
      allowedEmails: [],
      keyResolver: async () => publicKey,
    });

    const jwt = await signToken({ email: 'luis@example.com' });
    await expect(service.verify(jwt)).rejects.toThrow(UnauthorizedError);
  });

  it('rejeita usuário fora da whitelist configurada', async () => {
    const service = new CloudflareJwtService({
      teamDomain: TEAM_DOMAIN,
      audience: AUDIENCE,
      allowedEmails: ['admin@example.com'],
      keyResolver: async () => publicKey,
    });

    const jwt = await signToken({ email: 'intruder@example.com' });
    await expect(service.verify(jwt)).rejects.toThrow(ForbiddenError);
  });

  it('rejeita token ausente', async () => {
    const service = new CloudflareJwtService({
      teamDomain: TEAM_DOMAIN,
      audience: AUDIENCE,
      allowedEmails: [],
      keyResolver: async () => publicKey,
    });

    await expect(service.verify(undefined)).rejects.toThrow(UnauthorizedError);
  });
});
