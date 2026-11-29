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
});
