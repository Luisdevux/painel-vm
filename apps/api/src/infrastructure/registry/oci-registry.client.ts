import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertSafeResolvedUrl } from '../../domain/policies/url-policy.js';

export interface ParsedImageRef {
  raw: string;
  registry: string;
  repository: string;
  tag: string;
  pinnedDigest: string | null;
  isLocalOnly: boolean;
}

export interface RemoteManifestResult {
  digest: string | null;
  archDigests: string[];
  error: string | null;
}

const MANIFEST_ACCEPT_HEADER = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

const MULTI_ARCH_CONTENT_TYPES = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
];

function currentOciArch(): string {
  if (process.arch === 'arm64') return 'arm64';
  if (process.arch === 'x64') return 'amd64';
  return process.arch;
}

/**
 * Faz parse de uma referência de imagem OCI/Docker (ex.: "nginx:1.27", "ghcr.io/org/app:latest",
 * "docker.io/library/redis@sha256:...", "localhost:5000/custom:dev").
 */
export function parseImageReference(rawImage: string): ParsedImageRef {
  const raw = rawImage.trim();
  let working = raw;
  let pinnedDigest: string | null = null;

  const atIdx = working.indexOf('@');
  if (atIdx !== -1) {
    pinnedDigest = working.slice(atIdx + 1).trim() || null;
    working = working.slice(0, atIdx);
  }

  // Separa tag apenas após a última barra para não confundir com porta de registry (host:5000/repo)
  const lastSlash = working.lastIndexOf('/');
  const lastColon = working.lastIndexOf(':');
  let tag = 'latest';
  if (lastColon > lastSlash) {
    tag = working.slice(lastColon + 1) || 'latest';
    working = working.slice(0, lastColon);
  }

  const parts = working.split('/').filter(Boolean);
  let registry = 'registry-1.docker.io';
  let repository = working;

  if (parts.length === 1) {
    repository = `library/${parts[0]!}`;
  } else if (parts.length >= 2) {
    const first = parts[0]!;
    const looksLikeRegistry = first.includes('.') || first.includes(':') || first === 'localhost';
    if (looksLikeRegistry) {
      registry = first.toLowerCase();
      repository = parts.slice(1).join('/');
    } else {
      repository = parts.join('/');
    }
  }

  if (registry === 'docker.io' || registry === 'index.docker.io' || registry === 'registry.hub.docker.com') {
    registry = 'registry-1.docker.io';
    if (!repository.includes('/')) {
      repository = `library/${repository}`;
    }
  }

  const hostOnly = registry.replace(/:\d+$/, '');
  const isLocalOnly =
    hostOnly === 'localhost' ||
    hostOnly === '127.0.0.1' ||
    hostOnly === '::1' ||
    hostOnly.endsWith('.local') ||
    hostOnly.endsWith('.internal') ||
    hostOnly.startsWith('10.') ||
    hostOnly.startsWith('192.168.');

  return {
    raw,
    registry,
    repository,
    tag,
    pinnedDigest,
    isLocalOnly,
  };
}

export function normalizeSha256Digest(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /(sha256:[a-f0-9]{64})/i.exec(raw);
  return m?.[1] ? m[1].toLowerCase() : null;
}

function readDockerBasicAuth(registry: string): string | null {
  try {
    const configPath = path.join(os.homedir(), '.docker', 'config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      auths?: Record<string, { auth?: string }>;
    };
    const auths = parsed.auths;
    if (!auths || typeof auths !== 'object') return null;

    const candidates =
      registry === 'registry-1.docker.io'
        ? [
            'https://index.docker.io/v1/',
            'index.docker.io',
            'registry-1.docker.io',
            'docker.io',
          ]
        : [registry, `https://${registry}`, `https://${registry}/v2/`];

    for (const key of candidates) {
      const entry = auths[key];
      if (entry?.auth && typeof entry.auth === 'string' && entry.auth.trim()) {
        return entry.auth.trim();
      }
    }
  } catch {
    // Sem ~/.docker/config.json ou formato incompatível — segue anônimo
  }
  return null;
}

export function parseWwwAuthenticateBearer(header: string): {
  realm: string;
  service?: string;
  scope?: string;
} | null {
  if (!/^bearer\s+/i.test(header)) return null;
  const params: Record<string, string> = {};
  const re = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(header)) !== null) {
    params[m[1]!.toLowerCase()] = m[2]!;
  }
  if (!params.realm) return null;
  return {
    realm: params.realm,
    service: params.service,
    scope: params.scope,
  };
}

async function safeFetchManual(
  url: string,
  init: RequestInit,
  maxRedirects = 1,
): Promise<Response> {
  let currentUrl = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeResolvedUrl(currentUrl, { blockPrivateNetworks: true });
    const res = await fetch(currentUrl, {
      ...init,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      await res.body?.cancel().catch(() => undefined);
      if (!loc || hop === maxRedirects) {
        return res;
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }
    return res;
  }
  throw new Error('Redirecionamento excessivo ao consultar registry OCI.');
}

async function fetchBearerToken(
  challenge: { realm: string; service?: string; scope?: string },
  basicAuth: string | null,
  timeoutMs: number,
): Promise<string | null> {
  const tokenUrl = new URL(challenge.realm);
  if (challenge.service) tokenUrl.searchParams.set('service', challenge.service);
  if (challenge.scope) tokenUrl.searchParams.set('scope', challenge.scope);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'VMControl-ImageRadar/2.0',
  };
  if (basicAuth) {
    headers.Authorization = `Basic ${basicAuth}`;
  }

  const res = await safeFetchManual(tokenUrl.toString(), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  const data = (await res.json().catch(() => null)) as
    | { token?: string; access_token?: string }
    | null;
  return data?.token ?? data?.access_token ?? null;
}

export interface FetchRemoteManifestOptions {
  timeoutMs?: number;
  localDigest?: string | null;
}

/**
 * Consulta o digest remoto (Docker-Content-Digest) de uma imagem via OCI Distribution v2 HEAD.
 * Se a imagem for multi-arch e o localDigest não bater com o índice de topo, busca a lista de
 * manifests (pequeno JSON) para extrair também os digests específicos da arquitetura do host
 * (evitando falsos positivos de "nova versão" em containerd/K3s).
 */
export async function fetchRemoteManifestDigest(
  ref: ParsedImageRef,
  opts: FetchRemoteManifestOptions = {},
): Promise<RemoteManifestResult> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  if (ref.isLocalOnly) {
    return { digest: null, archDigests: [], error: null };
  }

  const manifestUrl = `https://${ref.registry}/v2/${ref.repository}/manifests/${encodeURIComponent(ref.tag)}`;
  const basicAuth = readDockerBasicAuth(ref.registry);

  try {
    const baseHeaders: Record<string, string> = {
      Accept: MANIFEST_ACCEPT_HEADER,
      'User-Agent': 'VMControl-ImageRadar/2.0',
    };

    let authHeader: string | null = null;
    let res = await safeFetchManual(manifestUrl, {
      method: 'HEAD',
      headers: baseHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 401) {
      const wwwAuth = res.headers.get('www-authenticate') ?? '';
      await res.body?.cancel().catch(() => undefined);
      const challenge = parseWwwAuthenticateBearer(wwwAuth);
      if (challenge) {
        const token = await fetchBearerToken(challenge, basicAuth, timeoutMs);
        if (!token) {
          return {
            digest: null,
            archDigests: [],
            error: 'Autenticação necessária no registry (imagem privada ou limite de taxa).',
          };
        }
        authHeader = `Bearer ${token}`;
      } else if (basicAuth) {
        authHeader = `Basic ${basicAuth}`;
      } else {
        return {
          digest: null,
          archDigests: [],
          error: 'Registry exigiu autenticação (401).',
        };
      }

      res = await safeFetchManual(manifestUrl, {
        method: 'HEAD',
        headers: {
          ...baseHeaders,
          Authorization: authHeader,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    const topDigest = normalizeSha256Digest(res.headers.get('docker-content-digest'));
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    await res.body?.cancel().catch(() => undefined);

    if (res.status === 429) {
      return {
        digest: null,
        archDigests: [],
        error: 'Rate-limit do registry atingido (HTTP 429).',
      };
    }
    if (res.status === 404) {
      return {
        digest: null,
        archDigests: [],
        error: 'Tag/imagem não encontrada no registry remoto (404).',
      };
    }
    if (!res.ok) {
      return {
        digest: null,
        archDigests: [],
        error: `Registry retornou HTTP ${res.status}.`,
      };
    }

    const archDigests: string[] = [];
    const normalizedLocal = normalizeSha256Digest(opts.localDigest);
    const isMultiArch = MULTI_ARCH_CONTENT_TYPES.some((ct) => contentType.includes(ct));

    // Se localDigest não coincidiu com o digest do manifest list, lê o índice para comparar digest da arch
    if (isMultiArch && normalizedLocal && topDigest && normalizedLocal !== topDigest) {
      try {
        const indexRes = await safeFetchManual(manifestUrl, {
          method: 'GET',
          headers: {
            ...baseHeaders,
            ...(authHeader ? { Authorization: authHeader } : {}),
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (indexRes.ok) {
          const indexJson = (await indexRes.json().catch(() => null)) as {
            manifests?: Array<{
              digest?: string;
              platform?: { os?: string; architecture?: string };
            }>;
          } | null;
          const hostArch = currentOciArch();
          for (const m of indexJson?.manifests ?? []) {
            const d = normalizeSha256Digest(m.digest);
            if (!d) continue;
            if (!m.platform || (m.platform.os === 'linux' && m.platform.architecture === hostArch)) {
              archDigests.push(d);
            }
          }
        } else {
          await indexRes.body?.cancel().catch(() => undefined);
        }
      } catch {
        // Best-effort — mantém apenas topDigest
      }
    }

    return { digest: topDigest, archDigests, error: null };
  } catch (err) {
    return {
      digest: null,
      archDigests: [],
      error: err instanceof Error ? err.message.slice(0, 160) : 'Falha de rede ao consultar registry.',
    };
  }
}
