import { ValidationError } from '../errors/app-error.js';

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata',
  '0.0.0.0',
  '::',
]);

/**
 * Valida URLs de Health-Check contra SSRF básico:
 * aceita apenas http/https e bloqueia metadados cloud (169.254.x.x / link-local).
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
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.startsWith('169.254.') ||
    host.startsWith('fe80:') ||
    host.startsWith('[fe80:')
  ) {
    throw new ValidationError(`Host bloqueado pela política anti-SSRF: ${host}`);
  }

  return parsed;
}
