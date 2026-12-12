import { describe, expect, it } from 'vitest';
import { assertAllowedModrinthCdnUrl } from './minecraft-modrinth.service.js';

describe('minecraft-modrinth.service — allowlist SSRF', () => {
  it('permite exclusivamente HTTPS de cdn.modrinth.com', () => {
    const parsed = assertAllowedModrinthCdnUrl(
      'https://cdn.modrinth.com/data/AANobbMI/versions/abc/sodium-0.5.jar',
    );
    expect(parsed.hostname).toBe('cdn.modrinth.com');
  });

  it('bloqueia HTTP, hosts externos e endpoints internos (IMDS/loopback)', () => {
    expect(() =>
      assertAllowedModrinthCdnUrl('http://cdn.modrinth.com/data/mod.jar'),
    ).toThrow(/não autorizado/);
    expect(() =>
      assertAllowedModrinthCdnUrl('https://evil.example.com/mod.jar'),
    ).toThrow(/não autorizado/);
    expect(() =>
      assertAllowedModrinthCdnUrl('https://169.254.169.254/latest/meta-data/'),
    ).toThrow(/não autorizado/);
    expect(() => assertAllowedModrinthCdnUrl('not-a-url')).toThrow(/inválida/);
  });
});
