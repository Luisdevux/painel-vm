import type { HostProcess, ProcessListResponse } from '@vmcontrol/shared';
import { assertSafePid } from '../../domain/policies/host-validators.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

export function parsePsOutput(stdout: string): HostProcess[] {
  const lines = stdout.trim().split('\n').slice(1);
  const items: HostProcess[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    if (!match) continue;

    items.push({
      pid: Number.parseInt(match[1]!, 10),
      ppid: Number.parseInt(match[2]!, 10),
      user: match[3]!,
      state: match[4]!,
      cpuPercent: Number.parseFloat(match[5]!) || 0,
      memPercent: Number.parseFloat(match[6]!) || 0,
      rssBytes: (Number.parseInt(match[7]!, 10) || 0) * 1024,
      elapsed: match[8]!,
      command: match[9]!.trim(),
    });
  }

  return items;
}

export class ProcessService {
  constructor(private readonly runner: CommandRunner) {}

  async list(limit = 150): Promise<ProcessListResponse> {
    if (process.platform !== 'linux') {
      return {
        total: 1,
        running: 1,
        processes: [
          {
            pid: process.pid,
            ppid: process.ppid,
            user: 'dev',
            state: 'R',
            cpuPercent: 0.4,
            memPercent: 0.8,
            rssBytes: process.memoryUsage().rss,
            elapsed: '00:05:00',
            command: 'node (dev preview)',
          },
        ],
        collectedAt: new Date().toISOString(),
      };
    }

    const { stdout } = await this.runner.run(
      'ps',
      ['-eo', 'pid,ppid,user:20,stat,pcpu,pmem,rss,etime,args', '--sort=-pcpu'],
      { timeoutMs: 6000 },
    );
    const all = parsePsOutput(stdout);
    const running = all.filter((p) => p.state.startsWith('R')).length;

    return {
      total: all.length,
      running,
      processes: all.slice(0, limit),
      collectedAt: new Date().toISOString(),
    };
  }

  async sendSignal(pid: number, signal: 'SIGTERM' | 'SIGKILL' | 'SIGHUP'): Promise<void> {
    const safePid = assertSafePid(pid);
    if (process.platform !== 'linux') return;

    const flag = signal === 'SIGKILL' ? '-9' : signal === 'SIGHUP' ? '-1' : '-15';
    await this.runner.run('kill', [flag, String(safePid)], { useSudo: true, timeoutMs: 5000 });
  }
}
