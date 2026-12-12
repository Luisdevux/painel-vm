import dns from 'node:dns/promises';
import net from 'node:net';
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

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (net.isIP(ip) !== 4) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
}

function extractEmbeddedIpv4FromIpv6(lower: string): [number, number, number, number] | null {
  // Dotted-decimal IPv4-mapped (::ffff:10.0.0.1) or compatible (::169.254.169.254)
  const dotted = /^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted?.[1]) {
    return parseIpv4Octets(dotted[1]);
  }
  // WHATWG URL normalized hex IPv4-mapped (::ffff:a00:1, ::ffff:c0a8:101, ::ffff:a9fe:a9fe, ::a9fe:a9fe, 64:ff9b::a9fe:a9fe)
  const hex2 = /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex2?.[1] && hex2?.[2]) {
    const hi = Number.parseInt(hex2[1], 16);
    const lo = Number.parseInt(hex2[2], 16);
    if (Number.isInteger(hi) && Number.isInteger(lo) && hi <= 0xffff && lo <= 0xffff) {
      return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
    }
  }
  return null;
}

function isIpv4MetadataOrLoopback([a, b, c, d]: [number, number, number, number]): boolean {
  if (a === 0 || a === 127) return true;
  if (a === 169 && b === 254) return true; // AWS/GCP/Oracle/Azure IMDS & link-local
  if (a === 100 && b === 100 && c === 100 && d === 200) return true; // Alibaba Cloud IMDS
  return false;
}

function isIpv4Private([a, b]: [number, number, number, number]): boolean {
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  return false;
}

export function isBlockedIpAddress(rawIp: string, blockPrivateNetworks = false): boolean {
  const clean = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;

  const v4 = parseIpv4Octets(clean);
  if (v4) {
    return isIpv4MetadataOrLoopback(v4) || (blockPrivateNetworks && isIpv4Private(v4));
  }

  if (net.isIP(clean) === 6) {
    if (clean === '::1' || clean === '::' || clean === 'fd00:ec2::254') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(clean)) return true; // IPv6 link-local fe80::/10
    const embedded = extractEmbeddedIpv4FromIpv6(clean);
    if (embedded) {
      if (isIpv4MetadataOrLoopback(embedded)) return true;
      if (blockPrivateNetworks && isIpv4Private(embedded)) return true;
    }
    if (blockPrivateNetworks && /^f[cd][0-9a-f]{2}:/i.test(clean)) return true; // ULA fc00::/7
  }

  return false;
}

/**
 * Valida URLs contra SSRF:
 * aceita apenas http/https, bloqueia loopback, metadados cloud (AWS/GCP/Oracle/Alibaba IMDS v4 e v6),
 * link-local, trailing-dot FQDN, IPv4-mapped IPv6 (decimal e hex) e, opcionalmente, redes privadas RFC1918/ULA.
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
  const unwrapped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const bareHost = unwrapped.replace(/\.+$/, '');

  if (
    !bareHost ||
    BLOCKED_HOSTNAMES.has(host) ||
    BLOCKED_HOSTNAMES.has(bareHost) ||
    bareHost.endsWith('.localhost') ||
    bareHost.endsWith('.internal') ||
    isBlockedIpAddress(bareHost, Boolean(opts?.blockPrivateNetworks))
  ) {
    throw new ValidationError(`Host bloqueado pela política anti-SSRF: ${host}`);
  }

  return parsed;
}

/**
 * Validação anti-SSRF assíncrona com resolução DNS (bloqueia domínios apontando para
 * IMDS 169.254.169.254, loopback 127.0.0.1/::1 e, opcionalmente, redes privadas RFC1918/ULA).
 */
export async function assertSafeResolvedUrl(
  rawUrl: string,
  opts?: { blockPrivateNetworks?: boolean },
): Promise<URL> {
  const parsed = assertSafeHealthCheckUrl(rawUrl, opts);
  const host = parsed.hostname.toLowerCase();
  const unwrapped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  const bareHost = unwrapped.replace(/\.+$/, '');

  if (net.isIP(bareHost)) {
    return parsed;
  }

  try {
    const records = await dns.lookup(bareHost, { all: true });
    for (const rec of records) {
      if (isBlockedIpAddress(rec.address, Boolean(opts?.blockPrivateNetworks))) {
        throw new ValidationError(
          `Host ${bareHost} resolve para endereço bloqueado pela política anti-SSRF (${rec.address}).`,
        );
      }
    }
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    // Falha de resolução DNS transitória (ENOTFOUND/EAI_AGAIN) será tratada pelo cliente HTTP chamador
  }

  return parsed;
}
