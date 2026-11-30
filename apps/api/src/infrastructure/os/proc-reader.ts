import fs from 'node:fs';
import os from 'node:os';
import type { DiskIoMetrics, HostMetricSnapshot } from '@vmcontrol/shared';
import { CommandRunner } from './command-runner.js';

interface CpuTimes {
  user: number;
  nice: number;
  system: number;
  idle: number;
  iowait: number;
  irq: number;
  softirq: number;
  steal: number;
}

interface NetSample {
  tsMs: number;
  rxBytes: number;
  txBytes: number;
}

export interface DiskStatsTotals {
  readsCompleted: number;
  sectorsRead: number;
  writesCompleted: number;
  sectorsWritten: number;
  ioTimeMs: number;
}

interface DiskIoSample extends DiskStatsTotals {
  tsMs: number;
}

const WHOLE_BLOCK_DEVICE_RE = /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/;

/**
 * Soma contadores de `/proc/diskstats` apenas para discos inteiros (evitando dupla contagem
 * com partições como sda1/nvme0n1p1 e excluindo loop/ram/dm).
 */
export function parseProcDiskstats(raw: string): DiskStatsTotals {
  let readsCompleted = 0;
  let sectorsRead = 0;
  let writesCompleted = 0;
  let sectorsWritten = 0;
  let ioTimeMs = 0;

  for (const line of raw.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 14) continue;
    const devName = parts[2] ?? '';
    if (!WHOLE_BLOCK_DEVICE_RE.test(devName)) continue;
    readsCompleted += Number.parseInt(parts[3] ?? '0', 10) || 0;
    sectorsRead += Number.parseInt(parts[5] ?? '0', 10) || 0;
    writesCompleted += Number.parseInt(parts[7] ?? '0', 10) || 0;
    sectorsWritten += Number.parseInt(parts[9] ?? '0', 10) || 0;
    ioTimeMs += Number.parseInt(parts[12] ?? '0', 10) || 0;
  }

  return { readsCompleted, sectorsRead, writesCompleted, sectorsWritten, ioTimeMs };
}

const DISK_CACHE_TTL_MS = 15_000;

export class ProcReader {
  private lastTotalCpu: CpuTimes | null = null;
  private lastCoreCpus: CpuTimes[] = [];
  private lastNetSample: NetSample | null = null;
  private lastDiskIoSample: DiskIoSample | null = null;
  private cachedDisk: {
    tsMs: number;
    value: { mount: string; totalBytes: number; usedBytes: number; availableBytes: number; usedPercent: number };
  } | null = null;

  constructor(private readonly runner: CommandRunner) {}

  async readSnapshot(): Promise<HostMetricSnapshot> {
    if (process.platform === 'linux') {
      return this.readLinuxSnapshot();
    }
    return this.readFallbackOsSnapshot();
  }

  private async readLinuxSnapshot(): Promise<HostMetricSnapshot> {
    const cpu = this.readLinuxCpu();
    const memory = this.readLinuxMemory();
    const load = this.readLinuxLoad();
    const disk = await this.readLinuxDisk();
    const diskIo = this.readLinuxDiskIo();
    const network = this.readLinuxNetwork();
    const keepalive = this.readKeepalive(memory.shmemBytes, load.load1);

    return {
      ts: new Date().toISOString(),
      cpu,
      memory,
      load,
      disk,
      diskIo,
      network,
      keepalive,
    };
  }

  private parseProcStatLine(parts: string[]): CpuTimes {
    const n = (idx: number) => Number.parseInt(parts[idx] ?? '0', 10) || 0;
    return {
      user: n(1),
      nice: n(2),
      system: n(3),
      idle: n(4),
      iowait: n(5),
      irq: n(6),
      softirq: n(7),
      steal: n(8),
    };
  }

  private computeCpuDelta(prev: CpuTimes | undefined, cur: CpuTimes) {
    if (!prev) {
      return { totalPercent: 0, userPercent: 0, systemPercent: 0, iowaitPercent: 0 };
    }
    const prevTotal =
      prev.user + prev.nice + prev.system + prev.idle + prev.iowait + prev.irq + prev.softirq + prev.steal;
    const curTotal =
      cur.user + cur.nice + cur.system + cur.idle + cur.iowait + cur.irq + cur.softirq + cur.steal;
    const dt = curTotal - prevTotal;
    if (dt <= 0) {
      return { totalPercent: 0, userPercent: 0, systemPercent: 0, iowaitPercent: 0 };
    }
    const dIdle = cur.idle + cur.iowait - (prev.idle + prev.iowait);
    const dUser = cur.user + cur.nice - (prev.user + prev.nice);
    const dSys = cur.system + cur.irq + cur.softirq - (prev.system + prev.irq + prev.softirq);
    const dIo = cur.iowait - prev.iowait;

    const pct = (v: number) => Number(Math.max(0, Math.min(100, (v / dt) * 100)).toFixed(1));
    return {
      totalPercent: pct(dt - dIdle),
      userPercent: pct(dUser),
      systemPercent: pct(dSys),
      iowaitPercent: pct(dIo),
    };
  }

  private readLinuxCpu() {
    const lines = fs.readFileSync('/proc/stat', 'utf8').split('\n');
    let totalCur: CpuTimes | null = null;
    const coresCur: CpuTimes[] = [];

    for (const line of lines) {
      if (line.startsWith('cpu ')) {
        totalCur = this.parseProcStatLine(line.trim().split(/\s+/));
      } else if (/^cpu\d+\s/.test(line)) {
        coresCur.push(this.parseProcStatLine(line.trim().split(/\s+/)));
      }
    }

    const total = totalCur
      ? this.computeCpuDelta(this.lastTotalCpu ?? undefined, totalCur)
      : { totalPercent: 0, userPercent: 0, systemPercent: 0, iowaitPercent: 0 };

    const perCorePercent = coresCur.map(
      (core, idx) => this.computeCpuDelta(this.lastCoreCpus[idx], core).totalPercent,
    );

    this.lastTotalCpu = totalCur;
    this.lastCoreCpus = coresCur;

    return {
      ...total,
      cores: Math.max(coresCur.length, os.cpus().length, 1),
      perCorePercent,
    };
  }

  private readLinuxMemory() {
    const text = fs.readFileSync('/proc/meminfo', 'utf8');
    const kb = (key: string) => {
      const m = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
      return m?.[1] ? Number.parseInt(m[1], 10) * 1024 : 0;
    };

    const totalBytes = kb('MemTotal');
    const availableBytes = kb('MemAvailable');
    const cachedBytes = kb('Cached') + kb('Buffers');
    const shmemBytes = kb('Shmem');
    const usedBytes = Math.max(0, totalBytes - availableBytes);
    const swapTotalBytes = kb('SwapTotal');
    const swapFreeBytes = kb('SwapFree');
    const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
    const usedPercent = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;

    return {
      totalBytes,
      usedBytes,
      availableBytes,
      cachedBytes,
      shmemBytes,
      usedPercent,
      swapTotalBytes,
      swapUsedBytes,
    };
  }

  private readLinuxLoad() {
    const parts = fs.readFileSync('/proc/loadavg', 'utf8').trim().split(/\s+/);
    return {
      load1: Number.parseFloat(parts[0] ?? '0') || 0,
      load5: Number.parseFloat(parts[1] ?? '0') || 0,
      load15: Number.parseFloat(parts[2] ?? '0') || 0,
    };
  }

  private async readLinuxDisk() {
    const now = Date.now();
    if (this.cachedDisk && now - this.cachedDisk.tsMs < DISK_CACHE_TTL_MS) {
      return this.cachedDisk.value;
    }

    // Preferência por syscall nativa statfsSync (zero fork/subprocesso, ~0 CPU)
    try {
      const st = fs.statfsSync('/');
      const blockSize = Number(st.bsize);
      const totalBytes = Number(st.blocks) * blockSize;
      const availableBytes = Number(st.bavail) * blockSize;
      const freeBytes = Number(st.bfree) * blockSize;
      const usedBytes = Math.max(0, totalBytes - freeBytes);
      const usedPercent = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
      const value = { mount: '/', totalBytes, usedBytes, availableBytes, usedPercent };
      this.cachedDisk = { tsMs: now, value };
      return value;
    } catch {
      // Fallback via df caso statfsSync falhe em algum kernel/container
    }

    try {
      const { stdout } = await this.runner.run('df', ['-B1', '-P', '/'], { timeoutMs: 5000 });
      const lines = stdout.trim().split('\n');
      const last = lines[lines.length - 1]?.trim().split(/\s+/) ?? [];
      const totalBytes = Number.parseInt(last[1] ?? '0', 10) || 0;
      const usedBytes = Number.parseInt(last[2] ?? '0', 10) || 0;
      const availableBytes = Number.parseInt(last[3] ?? '0', 10) || 0;
      const usedPercent = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
      const value = { mount: '/', totalBytes, usedBytes, availableBytes, usedPercent };
      this.cachedDisk = { tsMs: now, value };
      return value;
    } catch {
      return { mount: '/', totalBytes: 0, usedBytes: 0, availableBytes: 0, usedPercent: 0 };
    }
  }

  private readLinuxDiskIo(): DiskIoMetrics {
    try {
      const raw = fs.readFileSync('/proc/diskstats', 'utf8');
      const cur = parseProcDiskstats(raw);
      const now = Date.now();
      let readBytesPerSec = 0;
      let writeBytesPerSec = 0;
      let readIops = 0;
      let writeIops = 0;
      let ioBusyPercent = 0;

      if (this.lastDiskIoSample && now > this.lastDiskIoSample.tsMs) {
        const dtSec = (now - this.lastDiskIoSample.tsMs) / 1000;
        const dSectorsRead = Math.max(0, cur.sectorsRead - this.lastDiskIoSample.sectorsRead);
        const dSectorsWritten = Math.max(0, cur.sectorsWritten - this.lastDiskIoSample.sectorsWritten);
        const dReads = Math.max(0, cur.readsCompleted - this.lastDiskIoSample.readsCompleted);
        const dWrites = Math.max(0, cur.writesCompleted - this.lastDiskIoSample.writesCompleted);
        const dIoMs = Math.max(0, cur.ioTimeMs - this.lastDiskIoSample.ioTimeMs);

        readBytesPerSec = Math.round((dSectorsRead * 512) / dtSec);
        writeBytesPerSec = Math.round((dSectorsWritten * 512) / dtSec);
        readIops = Number((dReads / dtSec).toFixed(1));
        writeIops = Number((dWrites / dtSec).toFixed(1));
        ioBusyPercent = Number(Math.min(100, (dIoMs / (dtSec * 1000)) * 100).toFixed(1));
      }

      this.lastDiskIoSample = { tsMs: now, ...cur };
      return { readBytesPerSec, writeBytesPerSec, readIops, writeIops, ioBusyPercent };
    } catch {
      return { readBytesPerSec: 0, writeBytesPerSec: 0, readIops: 0, writeIops: 0, ioBusyPercent: 0 };
    }
  }

  private readLinuxNetwork() {
    try {
      const lines = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2);
      const ignoredIfPrefixes = ['lo:', 'veth', 'cni', 'docker', 'br-', 'flannel', 'cali', 'virbr', 'kube-ipvs'];
      let rxBytes = 0;
      let txBytes = 0;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || ignoredIfPrefixes.some((prefix) => trimmed.startsWith(prefix))) {
          continue;
        }
        const [, statsPart] = trimmed.split(':');
        if (!statsPart) continue;
        const cols = statsPart.trim().split(/\s+/);
        rxBytes += Number.parseInt(cols[0] ?? '0', 10) || 0;
        txBytes += Number.parseInt(cols[8] ?? '0', 10) || 0;
      }

      const now = Date.now();
      let rxBytesPerSec = 0;
      let txBytesPerSec = 0;

      if (this.lastNetSample && now > this.lastNetSample.tsMs) {
        const dtSec = (now - this.lastNetSample.tsMs) / 1000;
        rxBytesPerSec = Math.max(0, Math.round((rxBytes - this.lastNetSample.rxBytes) / dtSec));
        txBytesPerSec = Math.max(0, Math.round((txBytes - this.lastNetSample.txBytes) / dtSec));
      }

      this.lastNetSample = { tsMs: now, rxBytes, txBytes };
      return { rxBytesPerSec, txBytesPerSec };
    } catch {
      return { rxBytesPerSec: 0, txBytesPerSec: 0 };
    }
  }

  private readKeepalive(shmemBytes: number, load1: number) {
    let ramReservedMb = 0;
    let active = false;
    try {
      const stat = fs.statSync('/mnt/ramload/load');
      ramReservedMb = Math.round(stat.size / (1024 * 1024));
      active = ramReservedMb > 100;
    } catch {
      ramReservedMb = Math.round(shmemBytes / (1024 * 1024));
      active = ramReservedMb > 1000;
    }
    return {
      active,
      ramReservedMb,
      cpuBurnActive: active && load1 < 1.2,
    };
  }

  /**
   * Fallback multiplataforma (ex.: desenvolvimento local no Windows).
   */
  private readFallbackOsSnapshot(): HostMetricSnapshot {
    const cpus = os.cpus();
    const coresCur: CpuTimes[] = cpus.map((c) => ({
      user: c.times.user,
      nice: c.times.nice,
      system: c.times.sys,
      idle: c.times.idle,
      iowait: 0,
      irq: c.times.irq,
      softirq: 0,
      steal: 0,
    }));

    const totalCur: CpuTimes = coresCur.reduce(
      (acc, cur) => ({
        user: acc.user + cur.user,
        nice: acc.nice + cur.nice,
        system: acc.system + cur.system,
        idle: acc.idle + cur.idle,
        iowait: 0,
        irq: acc.irq + cur.irq,
        softirq: 0,
        steal: 0,
      }),
      { user: 0, nice: 0, system: 0, idle: 0, iowait: 0, irq: 0, softirq: 0, steal: 0 },
    );

    const total = this.computeCpuDelta(this.lastTotalCpu ?? undefined, totalCur);
    const perCorePercent = coresCur.map(
      (core, idx) => this.computeCpuDelta(this.lastCoreCpus[idx], core).totalPercent,
    );
    this.lastTotalCpu = totalCur;
    this.lastCoreCpus = coresCur;

    const totalBytes = os.totalmem();
    const availableBytes = os.freemem();
    const usedBytes = Math.max(0, totalBytes - availableBytes);
    const usedPercent = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
    const [load1 = 0, load5 = 0, load15 = 0] = os.loadavg();

    return {
      ts: new Date().toISOString(),
      cpu: {
        ...total,
        cores: Math.max(cpus.length, 1),
        perCorePercent,
      },
      memory: {
        totalBytes,
        usedBytes,
        availableBytes,
        cachedBytes: 0,
        shmemBytes: 0,
        usedPercent,
        swapTotalBytes: 0,
        swapUsedBytes: 0,
      },
      load: {
        load1: Number(load1.toFixed(2)),
        load5: Number(load5.toFixed(2)),
        load15: Number(load15.toFixed(2)),
      },
      disk: {
        mount: '/',
        totalBytes: 0,
        usedBytes: 0,
        availableBytes: 0,
        usedPercent: 0,
      },
      diskIo: {
        readBytesPerSec: 0,
        writeBytesPerSec: 0,
        readIops: 0,
        writeIops: 0,
        ioBusyPercent: 0,
      },
      network: {
        rxBytesPerSec: 0,
        txBytesPerSec: 0,
      },
      keepalive: {
        active: false,
        ramReservedMb: 0,
        cpuBurnActive: false,
      },
    };
  }
}
