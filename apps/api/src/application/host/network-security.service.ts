import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type {
  AddUfwRuleBody,
  CommandOutputResponse,
  Fail2BanJail,
  LinuxLoginUser,
  ListeningPort,
  LoginHistoryEntry,
  NetworkInterfaceInfo,
  NetworkOverviewResponse,
  SecurityIntrusionsResponse,
  SecurityPostureResponse,
  SshAuthorizedKey,
  SshIntrusionEntry,
  UfwRule,
  UfwStatus,
  VmSshIdentityResponse,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import {
  assertSafeIpOrCidr,
  assertSafeNetworkTarget,
  assertSafeSshPublicKey,
  assertSafeUfwPort,
} from '../../domain/policies/host-validators.js';
import { assertSafeResolvedUrl, isBlockedIpAddress } from '../../domain/policies/url-policy.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

export function parseSsOutput(stdout: string): ListeningPort[] {
  const lines = stdout.trim().split('\n').slice(1);
  const ports: ListeningPort[] = [];

  for (const rawLine of lines) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 5) continue;
    const protocol = parts[0]!;
    const state = parts[1]!;
    const local = parts[4]!;
    const lastColon = local.lastIndexOf(':');
    if (lastColon === -1) continue;

    const localAddress = local.slice(0, lastColon);
    const localPort = local.slice(lastColon + 1);
    const procCol = parts.slice(6).join(' ');
    const procMatch = procCol.match(/"([^"]+)",pid=(\d+)/);

    ports.push({
      protocol,
      localAddress,
      localPort,
      state,
      processName: procMatch?.[1] ?? null,
      pid: procMatch?.[2] ? Number.parseInt(procMatch[2], 10) : null,
    });
  }

  return ports;
}

export function parseUfwStatus(stdout: string): UfwStatus {
  const lines = stdout.split('\n');
  const active = /^Status:\s+active/im.test(stdout);
  const rules: UfwRule[] = [];

  for (const rawLine of lines) {
    const match = rawLine.match(
      /^\[\s*(\d+)\]\s+(.+?)\s+(ALLOW|DENY|REJECT|LIMIT)(?:\s+(?:IN|OUT|FWD))?\s+(.+)$/i,
    );
    if (!match) continue;
    rules.push({
      number: Number.parseInt(match[1]!, 10),
      to: match[2]!.trim(),
      action: match[3]!.toUpperCase(),
      from: match[4]!.trim(),
      raw: rawLine.trim(),
    });
  }

  return {
    available: true,
    active,
    rules,
    raw: stdout.trim(),
  };
}

const SSH_KEY_TYPES = new Set([
  'ssh-ed25519',
  'ssh-rsa',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ssh-ed25519@openssh.com',
  'sk-ecdsa-sha2-nistp256@openssh.com',
]);

export function parseAuthorizedKeys(content: string): SshAuthorizedKey[] {
  const keys: SshAuthorizedKey[] = [];
  content.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) return;
    // Suporta opções OpenSSH opcionais antes do tipo da chave (ex.: no-port-forwarding,... ssh-rsa AAAA...)
    let typeIdx = parts.findIndex((p) => SSH_KEY_TYPES.has(p));
    if (typeIdx === -1) typeIdx = 0;
    const type = parts[typeIdx];
    const blob = parts[typeIdx + 1];
    if (!type || !blob) return;
    const comment = parts.slice(typeIdx + 2).join(' ') || 'sem-comentário';
    const preview = `${blob.slice(0, 14)}...${blob.slice(-10)}`;
    keys.push({ index, type, comment, preview });
  });
  return keys;
}

export class NetworkSecurityService {
  private readonly authorizedKeysPath: string;

  constructor(private readonly runner: CommandRunner) {
    this.authorizedKeysPath = path.join(os.homedir(), '.ssh', 'authorized_keys');
  }

  async getOverview(): Promise<NetworkOverviewResponse> {
    const interfaces = this.readInterfaces();
    const sshKeys = this.readSshKeys();

    if (process.platform !== 'linux') {
      return {
        interfaces,
        ports: [],
        ufw: { available: false, active: false, rules: [], raw: 'Indisponível fora do Linux' },
        sshKeys,
        recentLogins: [],
      };
    }

    const [ports, ufw, recentLogins] = await Promise.all([
      this.readListeningPorts(),
      this.readUfw(),
      this.readRecentLogins(),
    ]);

    return { interfaces, ports, ufw, sshKeys, recentLogins };
  }

  private readInterfaces(): NetworkInterfaceInfo[] {
    const nets = os.networkInterfaces();
    const list: NetworkInterfaceInfo[] = [];
    for (const [name, addrs] of Object.entries(nets)) {
      if (!addrs || addrs.length === 0) continue;
      list.push({
        name,
        mac: addrs[0]?.mac ?? '00:00:00:00:00:00',
        internal: addrs.every((a) => a.internal),
        addresses: addrs.map((a) => ({
          family: String(a.family),
          address: a.address,
          cidr: a.cidr ?? null,
        })),
      });
    }
    return list;
  }

  private async readListeningPorts(): Promise<ListeningPort[]> {
    try {
      const { stdout } = await this.runner.run('ss', ['-tulpn'], { useSudo: true, timeoutMs: 6000 });
      return parseSsOutput(stdout);
    } catch {
      try {
        const { stdout } = await this.runner.run('ss', ['-tulpn'], { timeoutMs: 6000 });
        return parseSsOutput(stdout);
      } catch {
        return [];
      }
    }
  }

  private async readUfw(): Promise<UfwStatus> {
    try {
      const { stdout } = await this.runner.run('ufw', ['status', 'numbered'], {
        useSudo: true,
        timeoutMs: 6000,
      });
      return parseUfwStatus(stdout);
    } catch (err) {
      return {
        available: false,
        active: false,
        rules: [],
        raw: err instanceof Error ? err.message : 'UFW indisponível',
      };
    }
  }

  async addUfwRule(body: AddUfwRuleBody): Promise<UfwStatus> {
    const port = assertSafeUfwPort(body.port);
    const fromIp = body.fromIp?.trim() ? assertSafeIpOrCidr(body.fromIp) : null;
    if (port.includes(':') && body.protocol === 'any') {
      throw new ValidationError(
        'Faixas de portas no UFW (ex.: 8000:8010) exigem especificar o protocolo "tcp" ou "udp".',
      );
    }
    if (process.platform !== 'linux') return this.readUfw();

    let args: string[];
    if (fromIp) {
      args = [body.action, 'from', fromIp, 'to', 'any', 'port', port];
      if (body.protocol !== 'any') {
        args.push('proto', body.protocol);
      }
    } else {
      const spec = body.protocol === 'any' ? port : `${port}/${body.protocol}`;
      args = [body.action, spec];
    }
    if (body.comment?.trim()) {
      args.push('comment', body.comment.trim().replace(/[\r\n"']/g, ''));
    }
    await this.runner.run('ufw', args, { useSudo: true, timeoutMs: 10_000 });
    return this.readUfw();
  }

  async toggleUfw(enabled: boolean): Promise<UfwStatus> {
    if (process.platform !== 'linux') return this.readUfw();
    if (enabled) {
      // Anti-lockout: garante porta SSH 22 liberada antes de ativar o firewall
      await this.runner
        .run('ufw', ['allow', '22/tcp', 'comment', 'SSH-anti-lockout'], {
          useSudo: true,
          timeoutMs: 10_000,
          allowNonZeroExit: true,
        })
        .catch(() => undefined);
      await this.runner.run('ufw', ['--force', 'enable'], { useSudo: true, timeoutMs: 10_000 });
    } else {
      await this.runner.run('ufw', ['disable'], { useSudo: true, timeoutMs: 10_000 });
    }
    return this.readUfw();
  }

  async banIpUfw(ip: string, comment?: string): Promise<UfwStatus> {
    const safeIp = assertSafeIpOrCidr(ip);
    if (process.platform !== 'linux') return this.readUfw();
    const cleanComment = comment?.trim().replace(/[\r\n"']/g, '');
    const insertArgs = ['insert', '1', 'deny', 'from', safeIp, 'to', 'any'];
    const fallbackArgs = ['deny', 'from', safeIp, 'to', 'any'];
    if (cleanComment) {
      insertArgs.push('comment', cleanComment);
      fallbackArgs.push('comment', cleanComment);
    }
    const res = await this.runner.run('ufw', insertArgs, {
      useSudo: true,
      timeoutMs: 10_000,
      allowNonZeroExit: true,
    });
    if ((res.exitCode ?? 0) !== 0) {
      // Quando ainda não há regras numeradas no UFW, `insert 1` retorna erro de posição inválida
      await this.runner.run('ufw', fallbackArgs, { useSudo: true, timeoutMs: 10_000 });
    }
    return this.readUfw();
  }

  async getSecurityIntrusions(): Promise<SecurityIntrusionsResponse> {
    const checkedAt = new Date().toISOString();
    if (process.platform !== 'linux') {
      return { sshFailedAttempts: [], fail2banInstalled: false, fail2banJails: [], checkedAt };
    }

    const ufw = await this.readUfw();
    const bannedInUfw = new Set(
      ufw.rules
        .filter((r) => r.action === 'DENY' || r.action === 'REJECT')
        .map((r) => (r.from.split('#')[0] ?? '').trim())
        .filter(Boolean),
    );

    // Lê últimas 1200 linhas do /var/log/auth.log ou faz fallback via journalctl ssh
    let logText = '';
    try {
      const { stdout } = await this.runner.run('tail', ['-n', '1200', '/var/log/auth.log'], {
        useSudo: true,
        timeoutMs: 6000,
        allowNonZeroExit: true,
      });
      logText = stdout;
    } catch {
      logText = '';
    }
    if (!logText.trim()) {
      const { stdout } = await this.runner
        .run('journalctl', ['-u', 'ssh', '-u', 'sshd', '-n', '800', '--no-pager'], {
          useSudo: true,
          timeoutMs: 6000,
          allowNonZeroExit: true,
        })
        .catch(() => ({ stdout: '' }));
      logText = stdout;
    }

    const byIp = new Map<string, { attempts: number; users: Set<string>; lastSeen: string }>();
    const failedRe =
      /(?:Failed password for (?:invalid user )?(\S+)|Invalid user (\S+)|Connection closed by authenticating user (\S+))\s+from\s+([0-9a-fA-F:.]+)/;

    for (const line of logText.split('\n')) {
      const m = line.match(failedRe);
      if (!m) continue;
      const user = m[1] || m[2] || m[3] || 'unknown';
      const ip = m[4]!;
      const tsPrefix = line.slice(0, 24).trim();
      const rec = byIp.get(ip) ?? { attempts: 0, users: new Set<string>(), lastSeen: tsPrefix };
      rec.attempts += 1;
      rec.users.add(user);
      rec.lastSeen = tsPrefix;
      byIp.set(ip, rec);
    }

    const sshFailedAttempts: SshIntrusionEntry[] = Array.from(byIp.entries())
      .map(([ip, info]) => ({
        ip,
        attempts: info.attempts,
        users: Array.from(info.users).slice(0, 8),
        lastSeen: info.lastSeen,
        banned: bannedInUfw.has(ip),
      }))
      .sort((a, b) => b.attempts - a.attempts)
      .slice(0, 40);

    // Verifica Fail2Ban se instalado
    let fail2banInstalled = false;
    const fail2banJails: Fail2BanJail[] = [];
    try {
      const { stdout, exitCode } = await this.runner.run('fail2ban-client', ['status'], {
        useSudo: true,
        timeoutMs: 5000,
        allowNonZeroExit: true,
      });
      if ((exitCode ?? 1) === 0) {
        fail2banInstalled = true;
        const jailMatch = stdout.match(/Jail list:\s*(.+)/i);
        const jailNames = (jailMatch?.[1] ?? '')
          .split(',')
          .map((j) => j.trim())
          .filter(Boolean);
        for (const jail of jailNames.slice(0, 10)) {
          const { stdout: jOut } = await this.runner
            .run('fail2ban-client', ['status', jail], {
              useSudo: true,
              timeoutMs: 5000,
              allowNonZeroExit: true,
            })
            .catch(() => ({ stdout: '' }));
          const num = (re: RegExp) => Number.parseInt(jOut.match(re)?.[1] ?? '0', 10) || 0;
          const ipsRaw = jOut.match(/Banned IP list:\s*(.*)/i)?.[1]?.trim() ?? '';
          fail2banJails.push({
            name: jail,
            currentlyFailed: num(/Currently failed:\s*(\d+)/i),
            totalFailed: num(/Total failed:\s*(\d+)/i),
            currentlyBanned: num(/Currently banned:\s*(\d+)/i),
            totalBanned: num(/Total banned:\s*(\d+)/i),
            bannedIps: ipsRaw ? ipsRaw.split(/\s+/).filter(Boolean) : [],
          });
        }
      }
    } catch {
      // Fail2Ban não instalado
    }

    return { sshFailedAttempts, fail2banInstalled, fail2banJails, checkedAt };
  }

  async banFail2banIp(jail: string, ip: string): Promise<void> {
    const safeIp = assertSafeIpOrCidr(ip);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(jail)) {
      throw new ValidationError('Nome de jail Fail2Ban inválido.');
    }
    if (process.platform !== 'linux') return;
    await this.runner.run('fail2ban-client', ['set', jail, 'banip', safeIp], {
      useSudo: true,
      timeoutMs: 8000,
    });
  }

  async unbanFail2banIp(jail: string, ip: string): Promise<void> {
    const safeIp = assertSafeIpOrCidr(ip);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(jail)) {
      throw new ValidationError('Nome de jail Fail2Ban inválido.');
    }
    if (process.platform !== 'linux') return;
    await this.runner.run('fail2ban-client', ['set', jail, 'unbanip', safeIp], {
      useSudo: true,
      timeoutMs: 8000,
    });
  }

  async deleteUfwRule(ruleNumber: number): Promise<UfwStatus> {
    if (process.platform !== 'linux') return this.readUfw();
    await this.runner.run('ufw', ['--force', 'delete', String(ruleNumber)], {
      useSudo: true,
      timeoutMs: 10_000,
    });
    return this.readUfw();
  }

  private readSshKeys(): SshAuthorizedKey[] {
    try {
      if (!fs.existsSync(this.authorizedKeysPath)) return [];
      const content = fs.readFileSync(this.authorizedKeysPath, 'utf8');
      return parseAuthorizedKeys(content);
    } catch {
      return [];
    }
  }

  private writeAuthorizedKeysAtomic(content: string): void {
    const sshDir = path.dirname(this.authorizedKeysPath);
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    const tmpPath = `${this.authorizedKeysPath}.tmp-${process.pid}-${Date.now()}`;
    try {
      fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
      try {
        fs.chmodSync(tmpPath, 0o600);
      } catch {
        // noop on Windows
      }
      fs.renameSync(tmpPath, this.authorizedKeysPath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // noop
      }
      fs.writeFileSync(this.authorizedKeysPath, content, { encoding: 'utf8', mode: 0o600 });
    }
    try {
      fs.chmodSync(this.authorizedKeysPath, 0o600);
    } catch {
      // noop on Windows
    }
  }

  addSshKey(publicKey: string): SshAuthorizedKey[] {
    const safeKey = assertSafeSshPublicKey(publicKey);
    const existing = fs.existsSync(this.authorizedKeysPath)
      ? fs.readFileSync(this.authorizedKeysPath, 'utf8')
      : '';
    const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
    this.writeAuthorizedKeysAtomic(`${existing}${prefix}${safeKey}\n`);
    return this.readSshKeys();
  }

  removeSshKey(index: number): SshAuthorizedKey[] {
    if (!fs.existsSync(this.authorizedKeysPath)) {
      throw new NotFoundError('Arquivo authorized_keys não encontrado.');
    }
    const content = fs.readFileSync(this.authorizedKeysPath, 'utf8');
    const parsedKeys = parseAuthorizedKeys(content);
    if (!parsedKeys.some((k) => k.index === index)) {
      throw new NotFoundError('Chave SSH não encontrada.');
    }
    if (parsedKeys.length <= 1) {
      throw new ForbiddenError(
        'Não é permitido remover a última chave SSH autorizada (proteção anti-lockout).',
      );
    }
    const lines = content.split('\n');
    lines.splice(index, 1);
    this.writeAuthorizedKeysAtomic(lines.join('\n'));
    return this.readSshKeys();
  }

  private async readRecentLogins(): Promise<LoginHistoryEntry[]> {
    try {
      const { stdout } = await this.runner.run('last', ['-n', '20', '-w'], { timeoutMs: 5000 });
      return stdout
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('wtmp begins'))
        .map((line) => {
          const parts = line.split(/\s+/);
          if (parts[0] === 'reboot' && parts[1] === 'system' && parts[2] === 'boot') {
            return {
              user: 'reboot',
              tty: 'system boot',
              host: parts[3] ?? '?',
              startedAt: parts.slice(4, 8).join(' '),
              raw: line,
            };
          }
          return {
            user: parts[0] ?? '?',
            tty: parts[1] ?? '?',
            host: parts[2] ?? '?',
            startedAt: parts.slice(3, 7).join(' '),
            raw: line,
          };
        });
    } catch {
      return [];
    }
  }

  private readKnownHostsList(): string[] {
    const knownPath = path.join(os.homedir(), '.ssh', 'known_hosts');
    try {
      if (!fs.existsSync(knownPath)) return [];
      const hosts = new Set<string>();
      for (const rawLine of fs.readFileSync(knownPath, 'utf8').split('\n')) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const firstField = line.split(/\s+/)[0] ?? '';
        if (!firstField || firstField.startsWith('|1|')) continue; // hashed host
        for (const h of firstField.split(',')) {
          const clean = h.replace(/^\[|\]:\d+$/g, '').trim();
          if (clean) hosts.add(clean);
        }
      }
      return Array.from(hosts).sort();
    } catch {
      return [];
    }
  }

  async getSshIdentity(): Promise<VmSshIdentityResponse> {
    const sshDir = path.join(os.homedir(), '.ssh');
    const candidates = [
      { pub: path.join(sshDir, 'id_ed25519.pub'), type: 'ed25519' },
      { pub: path.join(sshDir, 'id_rsa.pub'), type: 'rsa' },
    ];
    const found = candidates.find((c) => fs.existsSync(c.pub));
    const knownHosts = this.readKnownHostsList();
    if (!found) {
      return { exists: false, publicKey: null, fingerprint: null, keyType: null, knownHosts };
    }
    const publicKey = fs.readFileSync(found.pub, 'utf8').trim();
    let fingerprint: string | null = null;
    if (process.platform === 'linux') {
      try {
        const { stdout } = await this.runner.run('ssh-keygen', ['-lf', found.pub], {
          timeoutMs: 4000,
        });
        fingerprint = stdout.trim() || null;
      } catch {
        fingerprint = null;
      }
    }
    return {
      exists: Boolean(publicKey),
      publicKey: publicKey || null,
      fingerprint,
      keyType: found.type,
      knownHosts,
    };
  }

  async generateSshIdentity(): Promise<VmSshIdentityResponse> {
    const sshDir = path.join(os.homedir(), '.ssh');
    const privPath = path.join(sshDir, 'id_ed25519');
    const pubPath = `${privPath}.pub`;
    if (fs.existsSync(pubPath)) {
      return this.getSshIdentity();
    }
    if (process.platform !== 'linux') {
      return {
        exists: true,
        publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDevModeMockKeyOnly vmcontrol@dev',
        fingerprint: '256 SHA256:dev-mock-fingerprint vmcontrol@dev (ED25519)',
        keyType: 'ed25519',
        knownHosts: this.readKnownHostsList(),
      };
    }
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    await this.runner.run(
      'ssh-keygen',
      ['-t', 'ed25519', '-N', '', '-C', `vmcontrol@${os.hostname()}`, '-f', privPath],
      { timeoutMs: 10_000 },
    );
    return this.getSshIdentity();
  }

  async addKnownHost(rawHost: string): Promise<VmSshIdentityResponse> {
    const host = rawHost.trim().toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9.-]{0,178}[a-z0-9])$/.test(host) || host.includes('..')) {
      throw new ValidationError(`Host SSH inválido: ${rawHost}`);
    }
    if (process.platform !== 'linux') {
      return this.getSshIdentity();
    }
    const { stdout } = await this.runner.run('ssh-keyscan', ['-T', '5', host], {
      timeoutMs: 10_000,
    });
    const newLines = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'));
    if (newLines.length === 0) {
      throw new ValidationError(`Não foi possível obter chaves SSH públicas de ${host}.`);
    }
    const sshDir = path.join(os.homedir(), '.ssh');
    const knownPath = path.join(sshDir, 'known_hosts');
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    const existing = fs.existsSync(knownPath) ? fs.readFileSync(knownPath, 'utf8') : '';
    const existingSet = new Set(existing.split('\n').map((l) => l.trim()).filter(Boolean));
    const merged = [
      ...existing.split('\n').filter((l) => l.trim().length > 0),
      ...newLines.filter((l) => !existingSet.has(l)),
    ];
    fs.writeFileSync(knownPath, `${merged.join('\n')}\n`, { encoding: 'utf8', mode: 0o644 });
    return this.getSshIdentity();
  }

  async getSecurityPosture(): Promise<SecurityPostureResponse> {
    let sshPort = '22';
    let permitRootLogin = 'prohibit-password (padrão)';
    let passwordAuthentication = 'yes (padrão)';
    let pubkeyAuthentication = 'yes (padrão)';
    let ufwDefaultIncoming: string | null = null;
    let ufwDefaultOutgoing: string | null = null;
    const loginUsers: LinuxLoginUser[] = [];
    const warnings: string[] = [];

    if (process.platform === 'linux') {
      // 1. Lê /etc/ssh/sshd_config e drop-ins em /etc/ssh/sshd_config.d/*.conf
      const configFiles: string[] = [];
      try {
        const dropInDir = '/etc/ssh/sshd_config.d';
        if (fs.existsSync(dropInDir)) {
          const files = fs
            .readdirSync(dropInDir)
            .filter((f) => f.endsWith('.conf'))
            .sort()
            .map((f) => path.join(dropInDir, f));
          configFiles.push(...files);
        }
      } catch {
        // noop
      }
      if (fs.existsSync('/etc/ssh/sshd_config')) {
        configFiles.push('/etc/ssh/sshd_config');
      }

      const foundDirectives = new Map<string, string>();
      for (const file of configFiles) {
        try {
          const raw = fs.readFileSync(file, 'utf8');
          for (const rawLine of raw.split('\n')) {
            const line = rawLine.replace(/#.*$/, '').trim();
            if (!line) continue;
            const match = line.match(/^([A-Za-z]+)\s+(.+)$/);
            if (!match) continue;
            const key = match[1]!.toLowerCase();
            // No OpenSSH, a primeira ocorrência da diretiva vence
            if (!foundDirectives.has(key)) {
              foundDirectives.set(key, match[2]!.trim());
            }
          }
        } catch {
          // arquivo protegido
        }
      }
      if (foundDirectives.has('port')) sshPort = foundDirectives.get('port')!;
      if (foundDirectives.has('permitrootlogin')) permitRootLogin = foundDirectives.get('permitrootlogin')!;
      if (foundDirectives.has('passwordauthentication')) {
        passwordAuthentication = foundDirectives.get('passwordauthentication')!;
      }
      if (foundDirectives.has('pubkeyauthentication')) {
        pubkeyAuthentication = foundDirectives.get('pubkeyauthentication')!;
      }

      // 2. Política padrão do UFW via `ufw status verbose`
      try {
        const { stdout } = await this.runner.run('ufw', ['status', 'verbose'], {
          useSudo: true,
          timeoutMs: 5000,
          allowNonZeroExit: true,
        });
        const defMatch = stdout.match(/Default:\s*(\w+)\s*\(incoming\),\s*(\w+)\s*\(outgoing\)/i);
        if (defMatch) {
          ufwDefaultIncoming = defMatch[1]!.toLowerCase();
          ufwDefaultOutgoing = defMatch[2]!.toLowerCase();
        }
      } catch {
        // noop
      }

      // 3. Usuários Linux com shell interativo e grupos privilegiados (/etc/passwd + /etc/group)
      try {
        const sudoUsers = new Set<string>(['root']);
        if (fs.existsSync('/etc/group')) {
          for (const line of fs.readFileSync('/etc/group', 'utf8').split('\n')) {
            const [grp, , , members] = line.split(':');
            if ((grp === 'sudo' || grp === 'admin' || grp === 'wheel') && members) {
              for (const m of members.split(',')) {
                if (m.trim()) sudoUsers.add(m.trim());
              }
            }
          }
        }
        if (fs.existsSync('/etc/passwd')) {
          for (const line of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) {
            const parts = line.split(':');
            if (parts.length < 7) continue;
            const username = parts[0]!;
            const uid = Number.parseInt(parts[2]!, 10);
            const home = parts[5]!;
            const shell = parts[6]!.trim();
            const nonInteractive =
              shell.endsWith('/nologin') || shell.endsWith('/false') || shell.endsWith('/sync');
            if (uid === 0 || (uid >= 1000 && uid < 65000 && !nonInteractive)) {
              loginUsers.push({
                username,
                uid,
                home,
                shell,
                isSudo: sudoUsers.has(username),
              });
            }
          }
        }
      } catch {
        // noop
      }

      if (passwordAuthentication.toLowerCase().startsWith('yes')) {
        warnings.push(
          'Autenticação SSH por senha parece habilitada — prefira exclusivamente chaves SSH (PasswordAuthentication no).',
        );
      }
      if (permitRootLogin.toLowerCase() === 'yes') {
        warnings.push('PermitRootLogin está definido como "yes" — recomenda-se "no" ou "prohibit-password".');
      }
      if (ufwDefaultIncoming === 'allow') {
        warnings.push('Política padrão de entrada do UFW está como ALLOW — recomenda-se DENY.');
      }
    }

    return {
      sshPort,
      permitRootLogin,
      passwordAuthentication,
      pubkeyAuthentication,
      ufwDefaultIncoming,
      ufwDefaultOutgoing,
      loginUsers,
      warnings,
    };
  }

  async runDiagnostic(
    tool: 'ping' | 'dig' | 'tcp' | 'tls',
    target: string,
    port?: number,
  ): Promise<CommandOutputResponse> {
    const safeTarget = assertSafeNetworkTarget(target);
    if (
      safeTarget.toLowerCase() === 'localhost' ||
      safeTarget.toLowerCase().endsWith('.internal') ||
      isBlockedIpAddress(safeTarget, false)
    ) {
      throw new ValidationError(
        `Alvo bloqueado pela política anti-SSRF (loopback/metadados cloud): ${safeTarget}`,
      );
    }
    if (tool !== 'dig') {
      const hostBracketed = safeTarget.includes(':') ? `[${safeTarget}]` : safeTarget;
      await assertSafeResolvedUrl(`https://${hostBracketed}:${port ?? 443}`);
    }
    const started = performance.now();

    if (tool === 'tcp') {
      const targetPort = port ?? 443;
      return new Promise<CommandOutputResponse>((resolve) => {
        const socket = net.createConnection({ host: safeTarget, port: targetPort, timeout: 5000 });
        const finish = (ok: boolean, message: string) => {
          socket.destroy();
          resolve({
            ok,
            output: message,
            durationMs: Math.round(performance.now() - started),
          });
        };
        socket.once('connect', () => {
          const elapsed = Math.round(performance.now() - started);
          finish(
            true,
            `✅ Conexão TCP estabelecida com ${safeTarget}:${targetPort} em ${elapsed}ms\nEndereço remoto: ${socket.remoteAddress ?? safeTarget}:${socket.remotePort ?? targetPort}`,
          );
        });
        socket.once('timeout', () => {
          finish(false, `⏱️ Timeout (5000ms) tentando conectar via TCP em ${safeTarget}:${targetPort}`);
        });
        socket.once('error', (err) => {
          finish(false, `❌ Falha TCP em ${safeTarget}:${targetPort}: ${err.message}`);
        });
      });
    }

    if (tool === 'tls') {
      const targetPort = port ?? 443;
      return new Promise<CommandOutputResponse>((resolve) => {
        const socket = tls.connect(
          {
            host: safeTarget,
            port: targetPort,
            servername: net.isIP(safeTarget) ? undefined : safeTarget,
            rejectUnauthorized: false,
            timeout: 6000,
          },
          () => {
            const cert = socket.getPeerCertificate();
            const proto = socket.getProtocol() ?? 'desconhecido';
            const authorized = socket.authorized;
            const authErr = socket.authorizationError;
            socket.end();

            if (!cert || Object.keys(cert).length === 0) {
              resolve({
                ok: false,
                output: `❌ Nenhum certificado TLS retornado por ${safeTarget}:${targetPort}.`,
                durationMs: Math.round(performance.now() - started),
              });
              return;
            }

            const expiresMs = Date.parse(cert.valid_to);
            const daysRemaining = Number.isFinite(expiresMs)
              ? Math.floor((expiresMs - Date.now()) / (1000 * 60 * 60 * 24))
              : null;

            const lines = [
              `Alvo: ${safeTarget}:${targetPort} (${proto})`,
              `Validação Cadeia TLS: ${authorized ? '✅ Válido e confiável' : `⚠️ Não confiável (${String(authErr)})`}`,
              `Subject (CN): ${cert.subject?.CN ?? JSON.stringify(cert.subject ?? {})}`,
              `Emissor (Issuer): ${cert.issuer?.O ?? cert.issuer?.CN ?? JSON.stringify(cert.issuer ?? {})}`,
              `SANs: ${cert.subjectaltname ?? '—'}`,
              `Válido de: ${cert.valid_from ?? '—'}`,
              `Expira em: ${cert.valid_to ?? '—'}${daysRemaining !== null ? ` (${daysRemaining} dias restantes)` : ''}`,
            ];
            resolve({
              ok: authorized && (daysRemaining === null || daysRemaining >= 0),
              output: lines.join('\n'),
              durationMs: Math.round(performance.now() - started),
            });
          },
        );
        socket.once('timeout', () => {
          socket.destroy();
          resolve({
            ok: false,
            output: `⏱️ Timeout (6000ms) no handshake TLS com ${safeTarget}:${targetPort}.`,
            durationMs: Math.round(performance.now() - started),
          });
        });
        socket.once('error', (err) => {
          socket.destroy();
          resolve({
            ok: false,
            output: `❌ Erro TLS em ${safeTarget}:${targetPort}: ${err.message}`,
            durationMs: Math.round(performance.now() - started),
          });
        });
      });
    }

    if (process.platform !== 'linux') {
      return {
        ok: true,
        output: `[dev] ${tool} ${safeTarget} (execução real disponível no Linux).`,
        durationMs: 5,
      };
    }

    const args = tool === 'ping' ? ['-c', '4', '-W', '3', safeTarget] : ['+time=4', '+tries=1', safeTarget];
    const { stdout, stderr, exitCode } = await this.runner.run(tool, args, {
      timeoutMs: 15_000,
      allowNonZeroExit: true,
    });
    return {
      ok: (exitCode ?? 0) === 0,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || `Comando ${tool} finalizado (código ${exitCode ?? 0}).`,
      durationMs: Math.round(performance.now() - started),
    };
  }
}
