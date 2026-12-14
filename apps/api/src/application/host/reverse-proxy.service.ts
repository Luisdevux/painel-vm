import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ReverseProxyActionResult,
  ReverseProxyConfigFile,
  ReverseProxyEngineName,
  ReverseProxyEngineSummary,
  ReverseProxyFileResponse,
  ReverseProxyOverview,
  ReverseProxySite,
  SaveReverseProxyFileBody,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

const ENGINE_ROOTS: Record<ReverseProxyEngineName, string> = {
  caddy: '/etc/caddy',
  nginx: '/etc/nginx',
};

const ENGINE_MAIN_CONFIG: Record<ReverseProxyEngineName, string> = {
  caddy: '/etc/caddy/Caddyfile',
  nginx: '/etc/nginx/nginx.conf',
};

const SAFE_CERT_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9.-]{1,250}[a-zA-Z0-9]$/;
const MAX_CONFIG_READ_BYTES = 512 * 1024;

export interface ParsedProxyBlock {
  domains: string[];
  upstreams: string[];
  tlsEnabled: boolean;
  certPath: string | null;
}

/**
 * Valida estritamente se um caminho de arquivo pertence ao diretório oficial do proxy
 * (`/etc/caddy` ou `/etc/nginx`), bloqueando traversal (`..`), bytes nulos e symlinks escapando da raiz.
 */
export function assertSafeProxyFilePath(
  engine: ReverseProxyEngineName,
  rawPath: string,
  opts?: { checkFilesystem?: boolean },
): string {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('\\')) {
    throw new ForbiddenError('Caminho de configuração de proxy inválido.');
  }
  const normalized = path.posix.normalize(trimmed);
  if (!normalized.startsWith('/') || normalized.includes('..')) {
    throw new ForbiddenError('Path traversal bloqueado em configuração de proxy.');
  }

  const root = ENGINE_ROOTS[engine];
  if (normalized === root || !normalized.startsWith(`${root}/`)) {
    throw new ForbiddenError(`Arquivo fora do diretório permitido (${root}).`);
  }

  const rel = normalized.slice(root.length + 1);
  if (engine === 'caddy') {
    const allowed =
      rel === 'Caddyfile' ||
      (/^conf\.d\/[a-zA-Z0-9._-]+\.(caddy|conf)$/.test(rel) && !rel.endsWith('.bak'));
    if (!allowed) {
      throw new ForbiddenError(
        'Para Caddy, apenas /etc/caddy/Caddyfile e /etc/caddy/conf.d/*.{caddy,conf} são editáveis.',
      );
    }
  } else {
    const allowed =
      rel === 'nginx.conf' ||
      (/^(sites-available|sites-enabled|conf\.d)\/[a-zA-Z0-9._-]+$/.test(rel) &&
        !rel.endsWith('.bak') &&
        !rel.endsWith('.dpkg-old'));
    if (!allowed) {
      throw new ForbiddenError(
        'Para Nginx, apenas nginx.conf, sites-available/*, sites-enabled/* e conf.d/* são editáveis.',
      );
    }
  }

  if (opts?.checkFilesystem !== false && process.platform === 'linux') {
    try {
      const rootReal = fs.realpathSync(root);
      if (fs.existsSync(normalized)) {
        const targetReal = fs.realpathSync(normalized);
        if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}/`)) {
          throw new ForbiddenError('Symlink aponta para fora do diretório do proxy reverso.');
        }
      } else {
        const parentDir = path.posix.dirname(normalized);
        if (fs.existsSync(parentDir)) {
          const parentReal = fs.realpathSync(parentDir);
          if (parentReal !== rootReal && !parentReal.startsWith(`${rootReal}/`)) {
            throw new ForbiddenError('Diretório pai resolve para fora do escopo do proxy.');
          }
        }
      }
    } catch (err) {
      if (err instanceof ForbiddenError) throw err;
      // Erros de leitura serão tratados adiante
    }
  }

  return normalized;
}

/**
 * Faz parse dos blocos de sites de um Caddyfile (domínios, reverse_proxy upstreams e TLS automático).
 */
export function parseCaddyfileSites(content: string): ParsedProxyBlock[] {
  const lines = content.split(/\r?\n/);
  const blocks: ParsedProxyBlock[] = [];
  let depth = 0;
  let currentHeader: string | null = null;
  let currentBody: string[] = [];

  for (const rawLine of lines) {
    // Remove comentários iniciados por # fora de strings simples
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;

    if (depth === 0) {
      if (line.endsWith('{')) {
        const header = line.slice(0, -1).trim();
        depth = 1;
        // Ignora bloco global `{ ... }` e snippets `(snippet) { ... }`
        if (!header || header.startsWith('(')) {
          currentHeader = null;
        } else {
          currentHeader = header;
          currentBody = [];
        }
      }
      continue;
    }

    const opens = (line.match(/\{/g) ?? []).length;
    const closes = (line.match(/\}/g) ?? []).length;
    if (currentHeader !== null) {
      currentBody.push(line);
    }
    depth += opens - closes;

    if (depth <= 0) {
      depth = 0;
      if (currentHeader) {
        const domains = currentHeader
          .split(/[,\s]+/)
          .map((d) => d.trim())
          .filter(Boolean);
        const upstreams: string[] = [];
        let tlsOff = false;
        let certPath: string | null = null;

        for (const bl of currentBody) {
          const rp = /^reverse_proxy\s+(.+)$/i.exec(bl);
          if (rp?.[1]) {
            const tokens = rp[1]
              .replace(/\{.*$/, '')
              .trim()
              .split(/\s+/)
              .filter((t) => t && !t.startsWith('@') && !t.startsWith('/*') && !t.startsWith('/'));
            for (const t of tokens) {
              if (!upstreams.includes(t)) upstreams.push(t);
            }
          }
          if (/^tls\s+off\b/i.test(bl)) {
            tlsOff = true;
          }
          const tlsCert = /^tls\s+(\/[^\s]+)\s+\/[^\s]+/i.exec(bl);
          if (tlsCert?.[1]) {
            certPath = tlsCert[1];
          }
        }

        const allHttpOrPort = domains.every(
          (d) => d.startsWith('http://') || /^:\d+$/.test(d) || d.endsWith(':80'),
        );
        blocks.push({
          domains: domains.map((d) => d.replace(/^https?:\/\//i, '')),
          upstreams,
          tlsEnabled: !tlsOff && !allHttpOrPort,
          certPath,
        });
      }
      currentHeader = null;
      currentBody = [];
    }
  }

  return blocks;
}

/**
 * Faz parse de blocos `server { ... }` de arquivos Nginx (server_name, proxy_pass/fastcgi_pass e TLS).
 */
export function parseNginxServerBlocks(content: string): ParsedProxyBlock[] {
  const lines = content.split(/\r?\n/);
  const blocks: ParsedProxyBlock[] = [];
  let inServer = false;
  let serverDepth = 0;
  let body: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;

    if (!inServer) {
      if (/^server\s*\{/.test(line)) {
        inServer = true;
        serverDepth = (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
        body = [line];
        if (serverDepth <= 0) {
          inServer = false;
        }
      }
      continue;
    }

    body.push(line);
    serverDepth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;

    if (serverDepth <= 0) {
      inServer = false;
      const joined = body.join('\n');
      const domains: string[] = [];
      const upstreams: string[] = [];
      let tlsEnabled = false;
      let certPath: string | null = null;

      for (const m of joined.matchAll(/\bserver_name\s+([^;]+);/gi)) {
        const names = (m[1] ?? '').trim().split(/\s+/).filter((n) => n && n !== '_');
        for (const n of names) {
          if (!domains.includes(n)) domains.push(n);
        }
      }

      for (const m of joined.matchAll(/\b(?:proxy_pass|fastcgi_pass|uwsgi_pass)\s+([^;]+);/gi)) {
        const target = (m[1] ?? '').trim();
        if (target && !upstreams.includes(target)) {
          upstreams.push(target);
        }
      }

      if (/\blisten\s+[^;]*\bssl\b/i.test(joined) || /\bssl_certificate\s+/i.test(joined)) {
        tlsEnabled = true;
      }

      const certMatch = /\bssl_certificate\s+([^;\s]+);/i.exec(joined);
      if (certMatch?.[1]) {
        certPath = certMatch[1].replace(/^["']|["']$/g, '');
      }

      if (domains.length > 0 || upstreams.length > 0) {
        blocks.push({
          domains: domains.length > 0 ? domains : ['default_server'],
          upstreams,
          tlsEnabled,
          certPath,
        });
      }
      body = [];
    }
  }

  return blocks;
}

export class ReverseProxyService {
  constructor(private readonly runner: CommandRunner) {}

  private async readTextSafe(filePath: string): Promise<string | null> {
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > MAX_CONFIG_READ_BYTES) return null;
      return fs.readFileSync(filePath, 'utf8');
    } catch {
      if (process.platform !== 'linux') return null;
      try {
        const { stdout } = await this.runner.run('cat', [filePath], {
          useSudo: true,
          timeoutMs: 5_000,
          maxBufferBytes: MAX_CONFIG_READ_BYTES,
        });
        return stdout;
      } catch {
        return null;
      }
    }
  }

  private async inspectLocalCertPem(
    certPath: string | null,
    domains: string[],
  ): Promise<{ tlsDaysRemaining: number | null; tlsExpiresAt: string | null; tlsIssuer: string | null }> {
    if (process.platform !== 'linux') {
      return { tlsDaysRemaining: null, tlsExpiresAt: null, tlsIssuer: null };
    }

    const candidates: string[] = [];
    if (
      certPath &&
      (certPath.startsWith('/etc/letsencrypt/') ||
        certPath.startsWith('/etc/ssl/') ||
        certPath.startsWith('/etc/nginx/ssl/'))
    ) {
      candidates.push(certPath);
    }
    for (const d of domains) {
      const clean = d.replace(/^\*\./, '').replace(/:\d+$/, '').trim();
      if (SAFE_CERT_DOMAIN_RE.test(clean)) {
        candidates.push(`/etc/letsencrypt/live/${clean}/fullchain.pem`);
      }
    }

    for (const candidate of candidates) {
      try {
        const pem = await this.readTextSafe(candidate);
        if (!pem || !pem.includes('BEGIN CERTIFICATE')) continue;
        const x509 = new crypto.X509Certificate(pem);
        const expiresMs = Date.parse(x509.validTo);
        if (!Number.isFinite(expiresMs)) continue;
        const daysRemaining = Math.floor((expiresMs - Date.now()) / (24 * 60 * 60 * 1000));
        const issuerMatch = /(?:^|\n)O=([^\n]+)|(?:^|\n)CN=([^\n]+)/.exec(x509.issuer);
        const issuer = (issuerMatch?.[1] ?? issuerMatch?.[2] ?? '').trim() || null;
        return {
          tlsDaysRemaining: daysRemaining,
          tlsExpiresAt: new Date(expiresMs).toISOString(),
          tlsIssuer: issuer ? issuer.slice(0, 80) : null,
        };
      } catch {
        // Tenta próximo candidato
      }
    }

    return { tlsDaysRemaining: null, tlsExpiresAt: null, tlsIssuer: null };
  }

  private async checkServiceStatus(engine: ReverseProxyEngineName): Promise<{
    active: boolean;
    status: string;
  }> {
    if (process.platform !== 'linux') {
      return { active: false, status: 'unavailable' };
    }
    try {
      const { stdout } = await this.runner.run('systemctl', ['is-active', `${engine}.service`], {
        timeoutMs: 4_000,
      });
      const st = stdout.trim() || 'unknown';
      return { active: st === 'active', status: st };
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (msg.includes('inactive')) return { active: false, status: 'inactive' };
      if (msg.includes('failed')) return { active: false, status: 'failed' };
      return { active: false, status: 'inactive' };
    }
  }

  private async detectVersion(engine: ReverseProxyEngineName): Promise<string | null> {
    if (process.platform !== 'linux') return null;
    try {
      const args = engine === 'caddy' ? ['version'] : ['-v'];
      const res = await this.runner.run(engine, args, { timeoutMs: 4_000 });
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const firstLine = combined.split(/\r?\n/).find(Boolean) ?? null;
      return firstLine ? firstLine.slice(0, 100) : null;
    } catch {
      return null;
    }
  }

  private collectConfigFiles(engine: ReverseProxyEngineName): ReverseProxyConfigFile[] {
    if (process.platform !== 'linux') return [];
    const root = ENGINE_ROOTS[engine];
    if (!fs.existsSync(root)) return [];

    const files: ReverseProxyConfigFile[] = [];
    const pushIfExists = (filePath: string, name: string, enabled: boolean) => {
      try {
        const stat = fs.statSync(filePath);
        if (!stat.isFile()) return;
        files.push({
          engine,
          path: filePath,
          name,
          sizeBytes: stat.size,
          enabled,
          modifiedAt: stat.mtime.toISOString(),
        });
      } catch {
        // Ignora arquivos inacessíveis ou links quebrados
      }
    };

    if (engine === 'caddy') {
      pushIfExists('/etc/caddy/Caddyfile', 'Caddyfile', true);
      const confDir = '/etc/caddy/conf.d';
      if (fs.existsSync(confDir)) {
        try {
          for (const entry of fs.readdirSync(confDir).sort()) {
            if (!/\.(caddy|conf)$/i.test(entry) || entry.endsWith('.bak')) continue;
            pushIfExists(`${confDir}/${entry}`, `conf.d/${entry}`, true);
          }
        } catch {
          // noop
        }
      }
    } else {
      pushIfExists('/etc/nginx/nginx.conf', 'nginx.conf', true);
      const enabledSet = new Set<string>();
      const enabledDir = '/etc/nginx/sites-enabled';
      if (fs.existsSync(enabledDir)) {
        try {
          for (const entry of fs.readdirSync(enabledDir)) {
            enabledSet.add(entry);
          }
        } catch {
          // noop
        }
      }

      const availDir = '/etc/nginx/sites-available';
      if (fs.existsSync(availDir)) {
        try {
          for (const entry of fs.readdirSync(availDir).sort()) {
            if (entry.endsWith('.bak') || entry.endsWith('.dpkg-old')) continue;
            pushIfExists(
              `${availDir}/${entry}`,
              `sites-available/${entry}`,
              enabledSet.has(entry),
            );
          }
        } catch {
          // noop
        }
      }

      const confDir = '/etc/nginx/conf.d';
      if (fs.existsSync(confDir)) {
        try {
          for (const entry of fs.readdirSync(confDir).sort()) {
            if (!entry.endsWith('.conf') || entry.endsWith('.bak')) continue;
            pushIfExists(`${confDir}/${entry}`, `conf.d/${entry}`, true);
          }
        } catch {
          // noop
        }
      }
    }

    return files;
  }

  private async inspectEngine(engine: ReverseProxyEngineName): Promise<ReverseProxyEngineSummary | null> {
    const version = await this.detectVersion(engine);
    const rootExists = process.platform === 'linux' && fs.existsSync(ENGINE_ROOTS[engine]);
    if (!version && !rootExists) {
      return null;
    }

    const [{ active, status }, files] = await Promise.all([
      this.checkServiceStatus(engine),
      Promise.resolve(this.collectConfigFiles(engine)),
    ]);

    const sites: ReverseProxySite[] = [];
    for (const file of files) {
      if (engine === 'nginx' && file.name === 'nginx.conf') continue;
      const content = await this.readTextSafe(file.path);
      if (!content) continue;

      const parsed =
        engine === 'caddy' ? parseCaddyfileSites(content) : parseNginxServerBlocks(content);
      for (const block of parsed) {
        const cert = block.tlsEnabled
          ? await this.inspectLocalCertPem(block.certPath, block.domains)
          : { tlsDaysRemaining: null, tlsExpiresAt: null, tlsIssuer: null };
        sites.push({
          engine,
          domains: block.domains,
          upstreams: block.upstreams,
          tlsEnabled: block.tlsEnabled,
          enabled: file.enabled,
          configPath: file.path,
          ...cert,
        });
      }
    }

    return {
      engine,
      installed: Boolean(version || rootExists),
      active,
      status,
      version,
      mainConfigPath: ENGINE_MAIN_CONFIG[engine],
      sites,
      files,
    };
  }

  async getOverview(): Promise<ReverseProxyOverview> {
    const [caddy, nginx] = await Promise.all([
      this.inspectEngine('caddy'),
      this.inspectEngine('nginx'),
    ]);
    const engines = [caddy, nginx].filter((e): e is ReverseProxyEngineSummary => Boolean(e));
    return {
      available: engines.length > 0,
      engines,
      checkedAt: new Date().toISOString(),
    };
  }

  async readConfigFile(
    engine: ReverseProxyEngineName,
    rawPath: string,
  ): Promise<ReverseProxyFileResponse> {
    const safePath = assertSafeProxyFilePath(engine, rawPath);
    if (process.platform === 'linux' && !fs.existsSync(safePath)) {
      throw new NotFoundError(`Arquivo de configuração não encontrado: ${safePath}`);
    }
    const content = await this.readTextSafe(safePath);
    if (content === null) {
      throw new NotFoundError(`Não foi possível ler o arquivo: ${safePath}`);
    }
    let modifiedAt: string | null = null;
    try {
      modifiedAt = fs.statSync(safePath).mtime.toISOString();
    } catch {
      modifiedAt = null;
    }
    return {
      engine,
      path: safePath,
      content,
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      modifiedAt,
    };
  }

  async validateConfig(engine: ReverseProxyEngineName): Promise<ReverseProxyActionResult> {
    if (process.platform !== 'linux') {
      return {
        ok: false,
        engine,
        validated: false,
        reloaded: false,
        rolledBack: false,
        output: 'Validação nativa de proxy disponível apenas em hosts Linux.',
      };
    }

    const args =
      engine === 'caddy' ? ['validate', '--config', '/etc/caddy/Caddyfile'] : ['-t'];
    try {
      const res = await this.runner.run(engine, args, { useSudo: true, timeoutMs: 12_000 });
      const output = `${res.stdout}\n${res.stderr}`.trim() || 'Sintaxe validada com sucesso.';
      return {
        ok: true,
        engine,
        validated: true,
        reloaded: false,
        rolledBack: false,
        output: output.slice(0, 4000),
      };
    } catch (err) {
      const output = err instanceof Error ? err.message : 'Falha na validação de sintaxe.';
      return {
        ok: false,
        engine,
        validated: false,
        reloaded: false,
        rolledBack: false,
        output: output.slice(0, 4000),
      };
    }
  }

  async reloadEngine(engine: ReverseProxyEngineName): Promise<ReverseProxyActionResult> {
    const check = await this.validateConfig(engine);
    if (!check.ok) {
      return check;
    }

    try {
      await this.runner.run('systemctl', ['reload', `${engine}.service`], {
        useSudo: true,
        timeoutMs: 15_000,
      });
      return {
        ok: true,
        engine,
        validated: true,
        reloaded: true,
        rolledBack: false,
        output: `${engine}.service recarregado com zero downtime após validação preflight.\n${check.output}`,
      };
    } catch (err) {
      return {
        ok: false,
        engine,
        validated: true,
        reloaded: false,
        rolledBack: false,
        output: err instanceof Error ? err.message : `Falha ao recarregar ${engine}.service.`,
      };
    }
  }

  /**
   * Salva arquivo de configuração de forma segura:
   * 1) Faz backup do conteúdo original em diretório temporário isolado (fora do /etc)
   * 2) Aplica o novo conteúdo via sudo cp
   * 3) Executa `caddy validate` ou `nginx -t`
   * 4) Se a validação falhar, restaura automaticamente o backup original (rollback atômico)
   * 5) Se passar e `reloadAfterSave` estiver ativo, executa `systemctl reload`
   */
  async saveConfigFile(body: SaveReverseProxyFileBody): Promise<ReverseProxyActionResult> {
    if (process.platform !== 'linux') {
      throw new ValidationError('Edição de proxy reverso disponível apenas em hosts Linux.');
    }

    const safePath = assertSafeProxyFilePath(body.engine, body.path);
    const existed = fs.existsSync(safePath);
    const previousContent = existed ? await this.readTextSafe(safePath) : null;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vmc-proxy-'));
    const nextFile = path.join(tmpDir, 'next.conf');
    const bakFile = path.join(tmpDir, 'backup.conf');

    try {
      fs.writeFileSync(nextFile, body.content, { encoding: 'utf8', mode: 0o644 });
      if (previousContent !== null) {
        fs.writeFileSync(bakFile, previousContent, { encoding: 'utf8', mode: 0o644 });
      }

      await this.runner.run('cp', [nextFile, safePath], {
        useSudo: true,
        timeoutMs: 8_000,
      });

      const validation = await this.validateConfig(body.engine);
      if (!validation.ok) {
        // Rollback imediato para não deixar configuração quebrada no servidor
        let rolledBack = false;
        try {
          if (previousContent !== null) {
            await this.runner.run('cp', [bakFile, safePath], {
              useSudo: true,
              timeoutMs: 8_000,
            });
            rolledBack = true;
          } else {
            await this.runner.run('unlink', [safePath], {
              useSudo: true,
              timeoutMs: 8_000,
            });
            rolledBack = true;
          }
        } catch {
          rolledBack = false;
        }
        return {
          ok: false,
          engine: body.engine,
          validated: false,
          reloaded: false,
          rolledBack,
          output: `Validação falhou — alteração revertida automaticamente.\n\n${validation.output}`,
        };
      }

      if (body.reloadAfterSave) {
        await this.runner.run('systemctl', ['reload', `${body.engine}.service`], {
          useSudo: true,
          timeoutMs: 15_000,
        });
        return {
          ok: true,
          engine: body.engine,
          validated: true,
          reloaded: true,
          rolledBack: false,
          output: `Configuração salva, validada e ${body.engine}.service recarregado com sucesso.\n${validation.output}`,
        };
      }

      return {
        ok: true,
        engine: body.engine,
        validated: true,
        reloaded: false,
        rolledBack: false,
        output: `Configuração salva e validada com sucesso.\n${validation.output}`,
      };
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // noop
      }
    }
  }
}
