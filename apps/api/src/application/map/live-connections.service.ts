import { readdir } from 'node:fs/promises';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

export interface LiveConnection {
  from: string;
  toIp: string;
  toPort: number;
}

const NETNS_DIR = '/run/netns';
const NETNS_NAME = /^cni-[a-f0-9-]+$/;
const FIRST_CLIENT_PORT = 30_000;
const REFRESH_MS = 120_000;
const REMEMBER_MS = 60 * 60_000;
const PARALLEL = 5;

const splitAddress = (raw: string) => {
  const at = raw.lastIndexOf(':');
  return {
    ip: raw.slice(0, at).replace(/^\[|\]$/g, '').replace(/^::ffff:/, ''),
    port: Number(raw.slice(at + 1)),
  };
};

export function parseOutgoing(stdout: string, isHost: boolean): LiveConnection[] {
  return stdout.split('\n').flatMap((line) => {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) return [];
    const local = splitAddress(parts[2]!);
    const peer = splitAddress(parts[3]!);
    if (!peer.port || peer.port >= FIRST_CLIENT_PORT || local.port < FIRST_CLIENT_PORT) return [];
    return [{ from: isHost ? 'host' : local.ip, toIp: peer.ip, toPort: peer.port }];
  });
}

export class LiveConnectionsService {
  private readonly seen = new Map<string, { connection: LiveConnection; at: number }>();
  private lastRead = 0;
  private reading: Promise<void> | null = null;

  constructor(private readonly runner: CommandRunner) {}

  async list(): Promise<LiveConnection[]> {
    if (process.platform !== 'linux') return [];
    if (Date.now() - this.lastRead > REFRESH_MS) {
      this.reading ??= this.read().finally(() => {
        this.reading = null;
      });
      await this.reading;
    }
    return [...this.seen.values()].map((s) => s.connection);
  }

  private async read(): Promise<void> {
    const spaces = (await readdir(NETNS_DIR).catch(() => [] as string[])).filter((name) =>
      NETNS_NAME.test(name),
    );
    const queue: Array<string | null> = [null, ...spaces];
    const now = Date.now();

    const worker = async () => {
      for (let space = queue.shift(); space !== undefined; space = queue.shift()) {
        const args = ['-Htn', 'state', 'established'];
        try {
          const { stdout } = space
            ? await this.runner.run('ss', ['-N', space, ...args], { useSudo: true, timeoutMs: 4000 })
            : await this.runner.run('ss', args, { timeoutMs: 4000 });
          for (const connection of parseOutgoing(stdout, space === null)) {
            this.seen.set(`${connection.from}>${connection.toIp}:${connection.toPort}`, {
              connection,
              at: now,
            });
          }
        } catch {
          // O pod pode ter saído entre a listagem e a leitura
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    for (const [key, entry] of this.seen) {
      if (now - entry.at > REMEMBER_MS) this.seen.delete(key);
    }
    this.lastRead = now;
  }
}
