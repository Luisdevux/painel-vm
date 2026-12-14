import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  DmesgResponse,
  HostSystemInfoResponse,
  OracleKeepAliveControl,
  SwapDevice,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

const SYSCTL_HIGHLIGHT_KEYS = [
  'vm.swappiness',
  'vm.overcommit_memory',
  'net.ipv4.ip_forward',
  'net.core.somaxconn',
  'fs.file-max',
  'fs.inotify.max_user_watches',
];

export class HostSystemService {
  private swapResizeRunning = false;

  constructor(
    private readonly runner: CommandRunner,
    private readonly k8sProvider: K8sClientProvider,
  ) {}

  async getSystemInfo(): Promise<HostSystemInfoResponse> {
    const hostname = os.hostname();
    const kernelRelease = os.release();
    const uptimeSeconds = Math.floor(os.uptime());

    let timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    let swapTotalBytes = 0;
    let swapUsedBytes = 0;
    const swapDevices: SwapDevice[] = [];
    let hostsContent = '';
    const sysctlHighlights: Array<{ key: string; value: string }> = [];

    if (process.platform === 'linux') {
      try {
        const { stdout } = await this.runner.run(
          'timedatectl',
          ['show', '--property=Timezone', '--value'],
          { timeoutMs: 4000 },
        );
        if (stdout.trim()) timezone = stdout.trim();
      } catch {
        // noop
      }

      try {
        const meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
        const kb = (key: string) =>
          (Number.parseInt(meminfo.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))?.[1] ?? '0', 10) ||
            0) * 1024;
        swapTotalBytes = kb('SwapTotal');
        swapUsedBytes = Math.max(0, swapTotalBytes - kb('SwapFree'));
      } catch {
        // noop
      }

      try {
        const { stdout } = await this.runner.run('swapon', ['--show', '--noheadings'], {
          timeoutMs: 4000,
          allowNonZeroExit: true,
        });
        for (const line of stdout.split('\n')) {
          const parts = line.trim().split(/\s+/);
          if (parts.length >= 5) {
            swapDevices.push({
              name: parts[0]!,
              type: parts[1]!,
              size: parts[2]!,
              used: parts[3]!,
              priority: parts[4]!,
            });
          }
        }
      } catch {
        // noop
      }

      try {
        hostsContent = fs.readFileSync('/etc/hosts', 'utf8');
      } catch {
        hostsContent = '';
      }

      try {
        const { stdout } = await this.runner.run('sysctl', [...SYSCTL_HIGHLIGHT_KEYS], {
          timeoutMs: 4000,
          allowNonZeroExit: true,
        });
        for (const line of stdout.split('\n')) {
          const eqIdx = line.indexOf('=');
          if (eqIdx === -1) continue;
          const key = line.slice(0, eqIdx).trim();
          const value = line.slice(eqIdx + 1).trim();
          if (key && value !== undefined) {
            sysctlHighlights.push({ key, value });
          }
        }
      } catch {
        // noop
      }
    }

    const keepalive = await this.inspectKeepAlive();

    return {
      hostname,
      timezone,
      kernelRelease,
      uptimeSeconds,
      swap: { totalBytes: swapTotalBytes, usedBytes: swapUsedBytes, devices: swapDevices },
      hostsContent,
      sysctlHighlights,
      keepalive,
    };
  }

  async getDmesg(onlyErrors = false, lines = 200): Promise<DmesgResponse> {
    if (process.platform !== 'linux') {
      return { entries: [], oomCount: 0 };
    }
    const args = ['-T'];
    if (onlyErrors) {
      args.push('--level=emerg,alert,crit,err,warn');
    }
    const { stdout } = await this.runner.run('dmesg', args, {
      useSudo: true,
      timeoutMs: 8000,
      maxBufferBytes: 16 * 1024 * 1024,
      allowNonZeroExit: true,
    });
    const allLines = stdout
      .split('\n')
      .map((l) => l.trimEnd())
      .filter(Boolean);
    const sliced = allLines.slice(-Math.min(500, Math.max(20, lines)));
    const entries = sliced.map((message) => {
      const isOom = /out of memory|oom-killer|killed process/i.test(message);
      const isError = isOom || /error|fail|segfault|panic|call trace|warn/i.test(message);
      return { message, isOom, isError };
    });
    const oomCount = allLines.filter((l) => /out of memory|oom-killer|killed process/i.test(l)).length;
    return { entries, oomCount };
  }

  async setHostname(hostname: string): Promise<void> {
    const clean = hostname.trim();
    if (!clean || clean.startsWith('-')) {
      throw new ValidationError('Hostname inválido.');
    }
    if (process.platform !== 'linux') return;
    await this.runner.run('hostnamectl', ['set-hostname', '--', clean], {
      useSudo: true,
      timeoutMs: 8000,
    });
  }

  async setTimezone(timezone: string): Promise<void> {
    const clean = timezone.trim();
    if (!clean || clean.startsWith('-') || !/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(clean)) {
      throw new ValidationError('Fuso horário inválido.');
    }
    if (process.platform !== 'linux') return;
    await this.runner.run('timedatectl', ['set-timezone', '--', clean], {
      useSudo: true,
      timeoutMs: 8000,
    });
  }

  async saveHostsFile(content: string): Promise<void> {
    if (content.includes('\0') || !content.includes('localhost')) {
      throw new ValidationError('Arquivo /etc/hosts inválido (deve preservar entrada localhost).');
    }
    if (process.platform !== 'linux') return;
    const tmpPath = path.join(os.tmpdir(), `vmcontrol-hosts-${crypto.randomUUID()}`);
    try {
      fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o644 });
      await this.runner.run('cp', [tmpPath, '/etc/hosts'], { useSudo: true, timeoutMs: 8000 });
      await this.runner.run('chmod', ['0644', '/etc/hosts'], { useSudo: true, timeoutMs: 5000 });
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // noop
      }
    }
  }

  private async syncSwapFstab(enabled: boolean): Promise<void> {
    const fstabPath = '/etc/fstab';
    if (!fs.existsSync(fstabPath)) return;
    const raw = fs.readFileSync(fstabPath, 'utf8');
    const keptLines = raw
      .split('\n')
      .filter((line) => !/^\s*\/swapfile\s+/.test(line));
    while (keptLines.length > 0 && keptLines[keptLines.length - 1] === '') {
      keptLines.pop();
    }
    if (enabled) {
      keptLines.push('/swapfile none swap sw 0 0');
    }
    const nextContent = `${keptLines.join('\n')}\n`;
    const tmpPath = path.join(os.tmpdir(), `vmcontrol-fstab-${crypto.randomUUID()}`);
    try {
      fs.writeFileSync(tmpPath, nextContent, { encoding: 'utf8', mode: 0o644 });
      await this.runner.run('cp', [tmpPath, fstabPath], { useSudo: true, timeoutMs: 8000 });
      await this.runner.run('chmod', ['0644', fstabPath], { useSudo: true, timeoutMs: 5000 });
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // noop
      }
    }
  }

  async resizeSwap(sizeGb: number): Promise<string> {
    if (!Number.isInteger(sizeGb) || sizeGb < 0 || sizeGb > 32) {
      throw new ValidationError('Tamanho de swap deve ser entre 0 e 32 GB.');
    }
    if (process.platform !== 'linux') {
      return `[dev] Swapfile simulado para ${sizeGb}G.`;
    }
    if (this.swapResizeRunning) {
      throw new ValidationError('Já existe um redimensionamento de swap em andamento.');
    }
    this.swapResizeRunning = true;
    try {
      const swapPath = '/swapfile';
      if (sizeGb > 0) {
        // Valida espaço em disco disponível (somando o tamanho atual do /swapfile se existir) antes de remover o swap atual
        try {
          const fsStats = fs.statfsSync('/');
          const freeBytes = Number(fsStats.bavail) * Number(fsStats.bsize);
          const existingSwapBytes = fs.existsSync(swapPath) ? fs.statSync(swapPath).size : 0;
          const requiredBytes = sizeGb * 1024 * 1024 * 1024 + 512 * 1024 * 1024; // +512 MiB margem de segurança
          if (freeBytes + existingSwapBytes < requiredBytes) {
            throw new ValidationError(
              `Espaço em disco insuficiente em / para criar swap de ${sizeGb} GB (mantenha pelo menos 512 MiB livres).`,
            );
          }
        } catch (err) {
          if (err instanceof ValidationError) throw err;
        }
      }

      // Verifica se /swapfile está ativo em /proc/swaps antes de swapoff para não apagar swapfile ainda montado
      let swapActive = false;
      try {
        const swapsRaw = fs.readFileSync('/proc/swaps', 'utf8');
        swapActive = swapsRaw.split('\n').some((l) => l.trim().startsWith(`${swapPath} `));
      } catch {
        swapActive = fs.existsSync(swapPath);
      }
      if (swapActive) {
        const offRes = await this.runner.run('swapoff', [swapPath], {
          useSudo: true,
          timeoutMs: 60_000,
          allowNonZeroExit: true,
        });
        if ((offRes.exitCode ?? 0) !== 0) {
          throw new ValidationError(
            `Não foi possível desativar /swapfile (RAM livre insuficiente para evacuar páginas em swap): ${offRes.stderr.trim() || `exit ${offRes.exitCode}`}`,
          );
        }
      }

      if (sizeGb === 0) {
        if (fs.existsSync(swapPath)) {
          await this.runner.run('unlink', [swapPath], { useSudo: true, timeoutMs: 10_000 });
        }
        await this.syncSwapFstab(false);
        return 'Swapfile desativado, removido e limpo do /etc/fstab.';
      }
      if (fs.existsSync(swapPath)) {
        await this.runner.run('unlink', [swapPath], { useSudo: true, timeoutMs: 10_000 });
      }
      await this.runner.run('fallocate', ['-l', `${sizeGb}G`, swapPath], {
        useSudo: true,
        timeoutMs: 60_000,
      });
      await this.runner.run('chmod', ['0600', swapPath], { useSudo: true, timeoutMs: 5000 });
      await this.runner.run('mkswap', [swapPath], { useSudo: true, timeoutMs: 30_000 });
      await this.runner.run('swapon', [swapPath], { useSudo: true, timeoutMs: 30_000 });
      await this.syncSwapFstab(true);
      return `Swapfile /swapfile recriado com ${sizeGb} GB, ativado e persistido em /etc/fstab.`;
    } finally {
      this.swapResizeRunning = false;
    }
  }

  private async inspectKeepAlive(): Promise<OracleKeepAliveControl> {
    const empty: OracleKeepAliveControl = {
      found: false,
      kind: 'none',
      namespace: 'kube-system',
      name: 'oracle-keepalive',
      paused: false,
      desired: 0,
      ready: 0,
      image: null,
      env: {},
    };
    if (!this.k8sProvider.isAvailable()) return empty;

    try {
      const { apps } = this.k8sProvider.requireClients();
      const ds = await apps.readNamespacedDaemonSet({
        namespace: 'kube-system',
        name: 'oracle-keepalive',
      });
      const selector = ds.spec?.template?.spec?.nodeSelector ?? {};
      const container = ds.spec?.template?.spec?.containers?.[0];
      const env: Record<string, string> = {};
      for (const item of container?.env ?? []) {
        if (item.name && item.value !== undefined) env[item.name] = item.value;
      }
      return {
        found: true,
        kind: 'daemonset',
        namespace: 'kube-system',
        name: 'oracle-keepalive',
        paused: selector['vmcontrol.io/paused'] === 'true',
        desired: ds.status?.desiredNumberScheduled ?? 0,
        ready: ds.status?.numberReady ?? 0,
        image: container?.image ?? null,
        env,
      };
    } catch {
      return empty;
    }
  }

  async controlKeepAlive(action: 'pause' | 'resume' | 'restart'): Promise<OracleKeepAliveControl> {
    const current = await this.inspectKeepAlive();
    if (!current.found) {
      throw new NotFoundError('DaemonSet kube-system/oracle-keepalive não encontrado no cluster K3s.');
    }
    const { apps } = this.k8sProvider.requireClients();
    const ds = await apps.readNamespacedDaemonSet({
      namespace: current.namespace,
      name: current.name,
    });
    if (!ds.spec?.template?.spec) {
      throw new ValidationError('Manifesto do DaemonSet oracle-keepalive incompleto.');
    }

    if (action === 'pause') {
      ds.spec.template.spec.nodeSelector = {
        ...(ds.spec.template.spec.nodeSelector ?? {}),
        'vmcontrol.io/paused': 'true',
      };
    } else if (action === 'resume') {
      const nextSelector = { ...(ds.spec.template.spec.nodeSelector ?? {}) };
      delete nextSelector['vmcontrol.io/paused'];
      ds.spec.template.spec.nodeSelector = Object.keys(nextSelector).length > 0 ? nextSelector : undefined;
    } else if (action === 'restart') {
      ds.spec.template.metadata = {
        ...(ds.spec.template.metadata ?? {}),
        annotations: {
          ...(ds.spec.template.metadata?.annotations ?? {}),
          'kubectl.kubernetes.io/restartedAt': new Date().toISOString(),
        },
      };
    }

    await apps.replaceNamespacedDaemonSet({
      namespace: current.namespace,
      name: current.name,
      body: ds,
    });
    return this.inspectKeepAlive();
  }
}
