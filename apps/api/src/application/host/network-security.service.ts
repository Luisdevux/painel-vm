import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AddUfwRuleBody,
  CommandOutputResponse,
  Fail2BanJail,
  ListeningPort,
  LoginHistoryEntry,
  NetworkInterfaceInfo,
  NetworkOverviewResponse,
  SecurityIntrusionsResponse,
  SshAuthorizedKey,
  SshIntrusionEntry,
  UfwRule,
  UfwStatus,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import {
  assertSafeIpOrCidr,
  assertSafeNetworkTarget,
  assertSafeSshPublicKey,
  assertSafeUfwPort,
} from '../../domain/policies/host-validators.js';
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

  async runDiagnostic(tool: 'ping' | 'dig', target: string): Promise<CommandOutputResponse> {
    const safeTarget = assertSafeNetworkTarget(target);
    const started = performance.now();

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
