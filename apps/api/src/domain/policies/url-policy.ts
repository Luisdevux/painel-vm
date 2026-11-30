import { ValidationError } from '../errors/app-error.js';

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata',
  '0.0.0.0',
  '::',
  '[::]',
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  '127.0.0.1',
  '::1',
]);

function isPrivateOrMetadataIp(bareHost: string): boolean {
  const lower = bareHost.toLowerCase();
  if (
    lower.startsWith('169.254.') ||
    lower.startsWith('127.') ||
    lower.startsWith('0.') ||
    lower === '::1' ||
    lower === '::' ||
    lower === 'fd00:ec2::254' ||
    /^fe[89ab][0-9a-f]:/i.test(lower) ||
    lower.startsWith('::ffff:169.254.') ||
    lower.startsWith('::ffff:a9fe:') ||
    lower.startsWith('::ffff:127.') ||
    lower.startsWith('::ffff:7f') ||
    lower === '::ffff:0.0.0.0' ||
    lower === '::ffff:0:0'
  ) {
    return true;
  }
  return false;
}

function isRfc1918OrUla(bareHost: string): boolean {
  const lower = bareHost.toLowerCase();
  if (lower.startsWith('10.') || lower.startsWith('::ffff:10.')) return true;
  if (lower.startsWith('192.168.') || lower.startsWith('::ffff:192.168.')) return true;
  if (/^(::ffff:)?172\.(1[6-9]|2\d|3[01])\./.test(lower)) return true;
  if (/^f[cd][0-9a-f]{2}:/i.test(lower)) return true;
  return false;
}

/**
 * Valida URLs contra SSRF:
 * aceita apenas http/https, bloqueia loopback, metadados cloud (AWS/GCP/Oracle IMDS v4 e v6),
 * link-local e, opcionalmente, redes privadas RFC1918/ULA.
 */
export function assertSafeHealthCheckUrl(
  rawUrl: string,
  opts?: { blockPrivateNetworks?: boolean },
): URL {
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
    bareHost.endsWith('.localhost') ||
    isPrivateOrMetadataIp(bareHost) ||
    (opts?.blockPrivateNetworks && isRfc1918OrUla(bareHost))
  ) {
    throw new ValidationError(`Host bloqueado pela política anti-SSRF: ${host}`);
  }

  return parsed;
}
