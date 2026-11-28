import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AddUfwRuleBody,
  CommandOutputResponse,
  ListeningPort,
  LoginHistoryEntry,
  NetworkInterfaceInfo,
  NetworkOverviewResponse,
  SshAuthorizedKey,
  UfwRule,
  UfwStatus,
} from '@vmcontrol/shared';
import { NotFoundError } from '../../domain/errors/app-error.js';
import {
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
    const match = rawLine.match(/^\[\s*(\d+)\]\s+(.+?)\s+(ALLOW|DENY|REJECT|LIMIT)(?:\s+(?:IN|OUT))?\s+(.+)$/i);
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

export function parseAuthorizedKeys(content: string): SshAuthorizedKey[] {
  const keys: SshAuthorizedKey[] = [];
  content.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) return;
    const type = parts[0]!;
    const blob = parts[1]!;
    const comment = parts.slice(2).join(' ') || 'sem-comentário';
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
    if (process.platform !== 'linux') return this.readUfw();

    const spec = body.protocol === 'any' ? port : `${port}/${body.protocol}`;
    const args = [body.action, spec];
    if (body.comment?.trim()) {
      args.push('comment', body.comment.trim().replace(/[\r\n"']/g, ''));
    }
    await this.runner.run('ufw', args, { useSudo: true, timeoutMs: 10_000 });
    return this.readUfw();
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

  addSshKey(publicKey: string): SshAuthorizedKey[] {
    const safeKey = assertSafeSshPublicKey(publicKey);
    const sshDir = path.dirname(this.authorizedKeysPath);
    fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
    const existing = fs.existsSync(this.authorizedKeysPath)
      ? fs.readFileSync(this.authorizedKeysPath, 'utf8')
      : '';
    const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(this.authorizedKeysPath, `${existing}${prefix}${safeKey}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    return this.readSshKeys();
  }

  removeSshKey(index: number): SshAuthorizedKey[] {
    if (!fs.existsSync(this.authorizedKeysPath)) {
      throw new NotFoundError('Arquivo authorized_keys não encontrado.');
    }
    const lines = fs.readFileSync(this.authorizedKeysPath, 'utf8').split('\n');
    if (index < 0 || index >= lines.length || !lines[index]?.trim()) {
      throw new NotFoundError('Chave SSH não encontrada.');
    }
    lines.splice(index, 1);
    fs.writeFileSync(this.authorizedKeysPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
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
    const { stdout, stderr } = await this.runner.run(tool, args, { timeoutMs: 15_000 });
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim(),
      durationMs: Math.round(performance.now() - started),
    };
  }
}
