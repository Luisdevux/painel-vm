import crypto from 'node:crypto';
import type { MinecraftModrinthHit, MinecraftModrinthSearchResponse } from '@vmcontrol/shared';
import { AppError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeModFileName } from '../../domain/policies/file-archive-policy.js';

const MODRINTH_API_BASE = 'https://api.modrinth.com/v2';
const ALLOWED_DOWNLOAD_HOSTS = new Set(['cdn.modrinth.com']);
const USER_AGENT = 'vmcontrol-panel/2.0 (minecraft-hub)';
const MAX_MOD_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ALLOWED_MODRINTH_ID_RE = /^[a-zA-Z0-9_-]{2,64}$/;
const SAFE_PLAYER_KEY_RE = /^[a-zA-Z0-9_-]{1,36}$/;

interface ModrinthApiSearchResponse {
  hits: Array<{
    project_id: string;
    slug: string;
    title: string;
    description: string;
    author: string;
    downloads: number;
    icon_url?: string | null;
    categories?: string[];
    versions?: string[];
    server_side?: string;
    client_side?: string;
    date_modified?: string;
  }>;
  total_hits: number;
}

interface ModrinthVersion {
  id: string;
  name: string;
  version_number: string;
  version_type: string;
  game_versions: string[];
  loaders: string[];
  files: Array<{
    url: string;
    filename: string;
    primary: boolean;
    size: number;
    hashes?: { sha512?: string; sha1?: string };
  }>;
}

interface AvatarCacheEntry {
  buffer: Buffer;
  expiresAt: number;
}

const avatarCache = new Map<string, AvatarCacheEntry>();
const AVATAR_TTL_MS = 60 * 60 * 1000;
const AVATAR_CACHE_MAX = 200;

export function assertAllowedModrinthCdnUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError('URL de download do Modrinth inválida.');
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new ValidationError(`Host de download não autorizado: ${parsed.hostname}`);
  }
  return parsed;
}

const PLUGIN_LOADERS = new Set(['paper', 'spigot', 'purpur', 'bukkit', 'folia', 'velocity', 'waterfall', 'bungeecord']);
const MOD_LOADERS = new Set(['forge', 'fabric', 'neoforge', 'quilt']);

export function isModrinthPluginLoader(loader?: string | null): boolean {
  return Boolean(loader && PLUGIN_LOADERS.has(loader.trim().toLowerCase()));
}

async function fetchModrinthSafe(
  url: string,
  init: RequestInit,
  contextLabel: string,
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    throw new AppError(
      502,
      'COMMAND_FAILED',
      `Falha de rede ao consultar ${contextLabel}: ${err instanceof Error ? err.message : 'timeout'}`,
    );
  }
}

export async function searchModrinthMods(params: {
  query: string;
  gameVersion?: string | null;
  loader?: string | null;
  limit?: number;
}): Promise<MinecraftModrinthSearchResponse> {
  const query = params.query.trim().slice(0, 120);
  const gameVersion = params.gameVersion?.trim() || null;
  const loader = params.loader?.trim().toLowerCase() || null;
  const limit = Math.max(1, Math.min(25, params.limit ?? 15));

  const projectType = isModrinthPluginLoader(loader) ? 'plugin' : 'mod';
  const facets: string[][] = [[`project_type:${projectType}`]];
  if (gameVersion && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(gameVersion)) {
    facets.push([`versions:${gameVersion}`]);
  }
  if (loader && (MOD_LOADERS.has(loader) || PLUGIN_LOADERS.has(loader))) {
    facets.push([`categories:${loader}`]);
  }

  const qs = new URLSearchParams({
    query,
    limit: String(limit),
    facets: JSON.stringify(facets),
  });

  const res = await fetchModrinthSafe(
    `${MODRINTH_API_BASE}/search?${qs.toString()}`,
    {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    },
    'Modrinth API',
  );
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    throw new AppError(502, 'COMMAND_FAILED', `Modrinth API respondeu HTTP ${res.status}.`);
  }
  const data = (await res.json()) as ModrinthApiSearchResponse;
  const hits: MinecraftModrinthHit[] = (data.hits ?? []).map((h) => ({
    projectId: h.project_id,
    slug: h.slug,
    title: h.title,
    description: h.description ?? '',
    author: h.author ?? 'desconhecido',
    downloads: h.downloads ?? 0,
    iconUrl: h.icon_url ?? null,
    categories: h.categories ?? [],
    versions: h.versions ?? [],
    serverSide: h.server_side ?? 'unknown',
    clientSide: h.client_side ?? 'unknown',
    dateModified: h.date_modified ?? new Date().toISOString(),
  }));

  return {
    query,
    gameVersion,
    loader,
    totalHits: data.total_hits ?? hits.length,
    hits,
  };
}

export async function downloadModrinthModJar(params: {
  projectId: string;
  gameVersion?: string | null;
  loader?: string | null;
}): Promise<{
  projectTitle: string;
  versionNumber: string;
  fileName: string;
  buffer: Buffer;
  sha512Verified: boolean;
}> {
  const projectId = params.projectId.trim();
  if (!ALLOWED_MODRINTH_ID_RE.test(projectId)) {
    throw new ValidationError('ID de projeto Modrinth inválido.');
  }

  const projectRes = await fetchModrinthSafe(
    `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}`,
    {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    },
    'Modrinth API (projeto)',
  );
  if (projectRes.status === 404) {
    await projectRes.body?.cancel().catch(() => undefined);
    throw new NotFoundError('Projeto não encontrado no Modrinth.');
  }
  if (!projectRes.ok) {
    await projectRes.body?.cancel().catch(() => undefined);
    throw new AppError(502, 'COMMAND_FAILED', `Falha ao consultar projeto Modrinth (HTTP ${projectRes.status}).`);
  }
  const projectData = (await projectRes.json()) as { title?: string; slug?: string };

  const qs = new URLSearchParams();
  const normalizedLoader = params.loader?.trim().toLowerCase() || '';
  if (normalizedLoader && (MOD_LOADERS.has(normalizedLoader) || PLUGIN_LOADERS.has(normalizedLoader))) {
    qs.set('loaders', JSON.stringify([normalizedLoader]));
  }
  if (params.gameVersion && /^[0-9]+\.[0-9]+(\.[0-9]+)?$/.test(params.gameVersion.trim())) {
    qs.set('game_versions', JSON.stringify([params.gameVersion.trim()]));
  }

  const versionsUrl = `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}/version${qs.toString() ? `?${qs.toString()}` : ''}`;
  const versionsRes = await fetchModrinthSafe(
    versionsUrl,
    {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    },
    'Modrinth API (versões)',
  );
  if (!versionsRes.ok) {
    await versionsRes.body?.cancel().catch(() => undefined);
    throw new AppError(502, 'COMMAND_FAILED', `Falha ao listar versões Modrinth (HTTP ${versionsRes.status}).`);
  }
  const versions = (await versionsRes.json()) as ModrinthVersion[];
  if (!Array.isArray(versions) || versions.length === 0) {
    throw new NotFoundError(
      `Nenhuma versão compatível encontrada no Modrinth${params.gameVersion ? ` para MC ${params.gameVersion}` : ''}${params.loader ? ` (${params.loader})` : ''}.`,
    );
  }

  const chosenVersion = versions.find((v) => v.version_type === 'release') ?? versions[0]!;
  const chosenFile =
    chosenVersion.files.find((f) => f.primary && f.filename.toLowerCase().endsWith('.jar')) ??
    chosenVersion.files.find((f) => f.filename.toLowerCase().endsWith('.jar'));

  if (!chosenFile) {
    throw new NotFoundError('A versão selecionada no Modrinth não possui arquivo .jar.');
  }
  if (chosenFile.size > MAX_MOD_DOWNLOAD_BYTES) {
    throw new ValidationError('O arquivo .jar excede o limite de segurança (256 MiB).');
  }

  const downloadUrl = assertAllowedModrinthCdnUrl(chosenFile.url);
  const safeFileName = assertSafeModFileName(chosenFile.filename);

  const fileRes = await fetchModrinthSafe(
    downloadUrl.toString(),
    {
      headers: { 'User-Agent': USER_AGENT },
      redirect: 'manual',
      signal: AbortSignal.timeout(60_000),
    },
    'CDN Modrinth',
  );
  if (fileRes.status >= 300 && fileRes.status < 400) {
    await fileRes.body?.cancel().catch(() => undefined);
    throw new AppError(502, 'COMMAND_FAILED', 'Redirecionamento fora do CDN oficial do Modrinth bloqueado por segurança.');
  }
  if (!fileRes.ok) {
    await fileRes.body?.cancel().catch(() => undefined);
    throw new AppError(502, 'COMMAND_FAILED', `Falha ao baixar arquivo do CDN Modrinth (HTTP ${fileRes.status}).`);
  }

  const declaredLen = Number.parseInt(fileRes.headers.get('content-length') ?? '0', 10);
  if (declaredLen > MAX_MOD_DOWNLOAD_BYTES) {
    await fileRes.body?.cancel().catch(() => undefined);
    throw new ValidationError('Arquivo excede o limite de segurança (256 MiB).');
  }

  const chunks: Buffer[] = [];
  let totalRead = 0;
  if (fileRes.body) {
    const reader = fileRes.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalRead += value.byteLength;
          if (totalRead > MAX_MOD_DOWNLOAD_BYTES) {
            await reader.cancel().catch(() => undefined);
            throw new ValidationError('Arquivo baixado excede o limite de segurança (256 MiB).');
          }
          chunks.push(Buffer.from(value));
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
  const buffer = Buffer.concat(chunks);
  if (buffer.length < 4 || !buffer.subarray(0, 4).equals(ZIP_MAGIC)) {
    throw new ValidationError('Arquivo baixado do Modrinth não possui assinatura ZIP/JAR válida.');
  }

  let sha512Verified = false;
  const expectedSha512 = chosenFile.hashes?.sha512?.toLowerCase();
  if (expectedSha512 && /^[0-9a-f]{128}$/.test(expectedSha512)) {
    const actualSha512 = crypto.createHash('sha512').update(buffer).digest('hex');
    if (actualSha512 !== expectedSha512) {
      throw new ValidationError('Verificação de integridade SHA-512 falhou para o mod baixado.');
    }
    sha512Verified = true;
  }

  return {
    projectTitle: projectData.title || projectData.slug || projectId,
    versionNumber: chosenVersion.version_number,
    fileName: safeFileName,
    buffer,
    sha512Verified,
  };
}

/**
 * Resolve UUID oficial (online-mode) via API pública da Mojang.
 * Em caso de falha/offline, retorna um UUID v3 compatível com `OfflinePlayer:<name>`.
 */
export async function resolveMinecraftPlayerUuid(username: string): Promise<{
  uuid: string;
  name: string;
  source: 'mojang' | 'offline';
}> {
  const clean = username.trim();
  if (!/^[a-zA-Z0-9_]{2,16}$/.test(clean)) {
    throw new ValidationError('Nome de jogador inválido (use 2-16 caracteres alfanuméricos ou _).');
  }

  try {
    const res = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(clean)}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const data = (await res.json()) as { id?: string; name?: string };
      if (data.id && /^[0-9a-f]{32}$/i.test(data.id)) {
        const id = data.id.toLowerCase();
        const formatted = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
        return { uuid: formatted, name: data.name || clean, source: 'mojang' };
      }
    }
  } catch {
    // Fallback para UUID offline determinístico (padrão Bukkit/Vanilla)
  }

  const md5 = crypto.createHash('md5').update(`OfflinePlayer:${clean}`, 'utf8').digest();
  md5[6] = (md5[6]! & 0x0f) | 0x30;
  md5[8] = (md5[8]! & 0x3f) | 0x80;
  const hex = md5.toString('hex');
  return {
    uuid: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    name: clean,
    source: 'offline',
  };
}

/**
 * Busca a cabeça 2D do jogador via proxy backend em cache (compatível com CSP `img-src 'self'`).
 */
export async function fetchMinecraftPlayerAvatarPng(nameOrUuid: string): Promise<Buffer | null> {
  const clean = nameOrUuid.trim();
  if (!SAFE_PLAYER_KEY_RE.test(clean)) {
    throw new ValidationError('Identificador de jogador inválido.');
  }
  const cacheKey = clean.toLowerCase();
  const cached = avatarCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.buffer;
  }

  const urls = [
    `https://minotar.net/helm/${encodeURIComponent(clean)}/64.png`,
    `https://mc-heads.net/avatar/${encodeURIComponent(clean)}/64`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(4_000),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        continue;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 0 && buf.length <= 128 * 1024 && buf.subarray(0, 8).equals(PNG_MAGIC)) {
        if (avatarCache.size >= AVATAR_CACHE_MAX) {
          const oldestKey = avatarCache.keys().next().value;
          if (oldestKey) avatarCache.delete(oldestKey);
        }
        avatarCache.set(cacheKey, { buffer: buf, expiresAt: Date.now() + AVATAR_TTL_MS });
        return buf;
      }
    } catch {
      // tenta próximo provedor
    }
  }

  return null;
}
