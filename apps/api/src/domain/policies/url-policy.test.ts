import { describe, expect, it } from 'vitest';
import { ValidationError } from '../errors/app-error.js';
import { assertSafeHealthCheckUrl } from './url-policy.js';

describe('UrlPolicy (anti-SSRF)', () => {
  it('permite URLs HTTP/HTTPS válidas', () => {
    const u = assertSafeHealthCheckUrl('https://rotardv.luisfelipe.dpdns.org/health');
    expect(u.hostname).toBe('rotardv.luisfelipe.dpdns.org');
  });

  it('bloqueia esquemas não HTTP(S)', () => {
    expect(() => assertSafeHealthCheckUrl('file:///etc/passwd')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('ftp://example.com')).toThrow(ValidationError);
  });

  it('bloqueia IPs de metadados cloud (169.254.169.254)', () => {
    expect(() => assertSafeHealthCheckUrl('http://169.254.169.254/opc/v2/instance/')).toThrow(
      ValidationError,
    );
    expect(() => assertSafeHealthCheckUrl('http://metadata.google.internal')).toThrow(
      ValidationError,
    );
    expect(() => assertSafeHealthCheckUrl('http://[::ffff:169.254.169.254]/latest/meta-data/')).toThrow(
      ValidationError,
    );
  });

  it('bloqueia loopback, link-local IPv6, AWS IPv6 IMDS e redes privadas quando solicitado', () => {
    expect(() => assertSafeHealthCheckUrl('http://localhost:3005/api/health')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('http://sub.localhost/')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('http://127.0.0.1:8080/')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('http://0.0.0.0/')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('http://[::1]:3005/')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('http://[fe80::1]/')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('http://[fd00:ec2::254]/latest/')).toThrow(ValidationError);

    expect(() =>
      assertSafeHealthCheckUrl('https://10.0.0.96/repo.git', { blockPrivateNetworks: true }),
    ).toThrow(ValidationError);
    expect(() =>
      assertSafeHealthCheckUrl('https://192.168.1.10/repo.git', { blockPrivateNetworks: true }),
    ).toThrow(ValidationError);
    expect(() =>
      assertSafeHealthCheckUrl('https://172.16.0.5/repo.git', { blockPrivateNetworks: true }),
    ).toThrow(ValidationError);

    // Trailing-dot FQDN & IPv4-mapped IPv6 hex normalization
    expect(() => assertSafeHealthCheckUrl('http://localhost./')).toThrow(ValidationError);
    expect(() => assertSafeHealthCheckUrl('http://metadata.google.internal./')).toThrow(ValidationError);
    expect(() =>
      assertSafeHealthCheckUrl('http://[::ffff:10.0.0.1]/', { blockPrivateNetworks: true }),
    ).toThrow(ValidationError);
    expect(() =>
      assertSafeHealthCheckUrl('http://[::ffff:192.168.1.1]/', { blockPrivateNetworks: true }),
    ).toThrow(ValidationError);

    // Domínios válidos iniciando com dígito não devem ser bloqueados
    expect(assertSafeHealthCheckUrl('https://0.pool.ntp.org/').hostname).toBe('0.pool.ntp.org');
  });
});
