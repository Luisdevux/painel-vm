import { ValidationError } from '../errors/app-error.js';

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata',
  '0.0.0.0',
  '::',
  '[::]',
]);

/**
 * Valida URLs de Health-Check contra SSRF:
 * aceita apenas http/https e bloqueia metadados cloud (169.254.x.x, link-local IPv6, IPv4-mapped IPv6).
 */
export function assertSafeHealthCheckUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError('URL inválida.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError('Apenas protocolos HTTP e HTTPS são permitidos.');
  }

  const host = parsed.hostname.toLowerCase();
  const bareHost = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    BLOCKED_HOSTNAMES.has(bareHost) ||
    bareHost.startsWith('169.254.') ||
    bareHost.startsWith('fe80:') ||
    bareHost.startsWith('::ffff:169.254.') ||
    bareHost.startsWith('::ffff:a9fe:') ||
    bareHost === '::ffff:0.0.0.0' ||
    bareHost === '::ffff:0:0'
  ) {
    throw new ValidationError(`Host bloqueado pela política anti-SSRF: ${host}`);
  }

  return parsed;
}
