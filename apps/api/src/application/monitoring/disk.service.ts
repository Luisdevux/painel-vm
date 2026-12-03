import fs from 'node:fs';
import type {
  ContainerImageItem,
  DiskCleanupResult,
  DiskCleanupTarget,
  DiskDirectoryUsage,
  DiskMount,
  DiskOverview,
} from '@vmcontrol/shared';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

const CRICTL_ENDPOINT = 'unix:///run/k3s/containerd/containerd.sock';
const IGNORED_FS_PREFIXES = ['tmpfs', 'devtmpfs', 'udev', 'overlay', 'squashfs', 'shm', 'none'];

export function parseDfOutput(stdout: string): DiskMount[] {
  const lines = stdout.trim().split('\n').slice(1);
  const mounts: DiskMount[] = [];

  for (const rawLine of lines) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 6) continue;
    const filesystem = parts[0]!;
    if (IGNORED_FS_PREFIXES.some((p) => filesystem.startsWith(p))) continue;

    const totalBytes = Number.parseInt(parts[1] ?? '0', 10) || 0;
    const usedBytes = Number.parseInt(parts[2] ?? '0', 10) || 0;
    const availableBytes = Number.parseInt(parts[3] ?? '0', 10) || 0;
    const mount = parts.slice(5).join(' ');
    if (totalBytes <= 0 || mount.startsWith('/snap/') || mount.startsWith('/run/')) continue;

    const usedPercent = Number(((usedBytes / totalBytes) * 100).toFixed(1));
    mounts.push({
      filesystem,
      mount,
      totalBytes,
      usedBytes,
      availableBytes,
      usedPercent,
    });
  }

  return mounts;
}

export function parseHumanSizeToBytes(raw: string): number {
  const cleaned = raw.trim();
  const match = cleaned.match(/^([\d.]+)\s*(B|K|M|G|T|kB|KB|KiB|MB|MiB|GB|GiB|TB|TiB)$/i);
  if (!match) return 0;
  const num = Number.parseFloat(match[1]!);
  const unit = match[2]!.toLowerCase();
  if (!Number.isFinite(num)) return 0;
  if (unit === 'b') return Math.round(num);
  if (unit === 'k' || unit === 'kb' || unit === 'kib') return Math.round(num * 1024);
  if (unit === 'm' || unit === 'mb' || unit === 'mib') return Math.round(num * 1024 * 1024);
  if (unit === 'g' || unit === 'gb' || unit === 'gib') return Math.round(num * 1024 * 1024 * 1024);
  if (unit === 't' || unit === 'tb' || unit === 'tib') return Math.round(num * 1024 * 1024 * 1024 * 1024);
  return 0;
}

export function parseCrictlImagesOutput(stdout: string): ContainerImageItem[] {
  const lines = stdout.trim().split('\n').slice(1);
  const images: ContainerImageItem[] = [];

  for (const rawLine of lines) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const repo = parts[0]!;
    const tag = parts[1]!;
    const id = parts[2]!;
    const sizeStr = parts.slice(3).join('');
    const sizeBytes = parseHumanSizeToBytes(sizeStr);
    if (sizeBytes <= 0) continue;

    images.push({
      repo,
      tag,
      id,
      sizeBytes,
      dangling: tag === '<none>' || repo === '<none>',
    });
  }

  return images.sort((a, b) => b.sizeBytes - a.sizeBytes);
}

export class DiskService {
  constructor(
    private readonly runner: CommandRunner,
    private readonly aplicacoesRoot: string,
  ) {}

  async getOverview(): Promise<DiskOverview> {
    if (process.platform !== 'linux') {
      return {
        mounts: [],
        directories: [],
        images: [],
        danglingBytes: 0,
        aptCacheBytes: 0,
        journalUsageBytes: 0,
        reclaimableBytes: 0,
        collectedAt: new Date().toISOString(),
      };
    }

    const [mounts, directories, images, journalUsageBytes] = await Promise.all([
      this.readMounts(),
      this.readKeyDirectories(),
      this.readContainerImages(),
      this.readJournalDiskUsage(),
    ]);

    const danglingBytes = images.filter((i) => i.dangling).reduce((sum, i) => sum + i.sizeBytes, 0);
    const aptCacheBytes = directories.find((d) => d.path === '/var/cache/apt')?.bytes ?? 0;
    const reclaimableJournal = Math.max(0, journalUsageBytes - 200 * 1024 * 1024);

    return {
      mounts,
      directories,
      images,
      danglingBytes,
      aptCacheBytes,
      journalUsageBytes,
      reclaimableBytes: danglingBytes + aptCacheBytes + reclaimableJournal,
      collectedAt: new Date().toISOString(),
    };
  }

  async cleanup(target: DiskCleanupTarget): Promise<DiskCleanupResult> {
    if (process.platform !== 'linux') {
      return {
        ok: true,
        imagesRemoved: 0,
        aptCleaned: false,
        journalCleaned: false,
        messages: ['Ambiente não-Linux: limpeza ignorada em modo desenvolvimento.'],
      };
    }

    let imagesRemoved = 0;
    let aptCleaned = false;
    let journalCleaned = false;
    const messages: string[] = [];
    let ok = true;

    if (target === 'images' || target === 'all') {
      try {
        const { stdout } = await this.runner.run(
          'crictl',
          ['--runtime-endpoint', CRICTL_ENDPOINT, 'rmi', '--prune'],
          { useSudo: true, timeoutMs: 60_000 },
        );
        imagesRemoved = (stdout.match(/^Deleted:/gm) ?? []).length;
        messages.push(`crictl prune: ${imagesRemoved} imagem(ns) removida(s).`);
      } catch (err) {
        ok = false;
        messages.push(
          `crictl prune falhou: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
        );
      }
    }

    if (target === 'apt' || target === 'all') {
      try {
        await this.runner.run('apt-get', ['clean'], { useSudo: true, timeoutMs: 30_000 });
        aptCleaned = true;
        messages.push('Cache APT limpo com sucesso (apt-get clean).');
      } catch (err) {
        ok = false;
        messages.push(`apt-get clean falhou: ${err instanceof Error ? err.message : 'erro desconhecido'}`);
      }
    }

    if (target === 'journal' || target === 'all') {
      try {
        const { stdout, stderr } = await this.runner.run(
          'journalctl',
          ['--vacuum-size=200M', '--vacuum-time=14d'],
          { useSudo: true, timeoutMs: 30_000 },
        );
        journalCleaned = true;
        const summary = [stdout, stderr].filter(Boolean).join(' ').trim();
        messages.push(
          summary
            ? `Journald vacuum: ${summary.slice(0, 180)}`
            : 'Logs antigos do systemd journald compactados (máx. 200M / 14 dias).',
        );
      } catch (err) {
        ok = false;
        messages.push(
          `journalctl vacuum falhou: ${err instanceof Error ? err.message : 'erro desconhecido'}`,
        );
      }
    }

    return { ok, imagesRemoved, aptCleaned, journalCleaned, messages };
  }

  private async readJournalDiskUsage(): Promise<number> {
    try {
      const { stdout } = await this.runner.run('journalctl', ['--disk-usage'], {
        useSudo: true,
        timeoutMs: 5000,
      });
      const match = stdout.match(/take up\s+([\d.]+\s*[A-Za-z]+)/i);
      return match ? parseHumanSizeToBytes(match[1]!) : 0;
    } catch {
      return 0;
    }
  }

  private async readMounts(): Promise<DiskMount[]> {
    try {
      const { stdout } = await this.runner.run('df', ['-B1', '-P'], { timeoutMs: 5000 });
      return parseDfOutput(stdout);
    } catch {
      return [];
    }
  }

  private async readKeyDirectories(): Promise<DiskDirectoryUsage[]> {
    const candidates = [
      { label: 'K3s & containerd', path: '/var/lib/rancher/k3s', useSudo: true },
      { label: 'Aplicações (VM)', path: this.aplicacoesRoot, useSudo: false },
      { label: 'Logs do Sistema', path: '/var/log', useSudo: true },
      { label: 'Cache APT', path: '/var/cache/apt', useSudo: true },
      { label: 'Pacotes Snap', path: '/snap', useSudo: false },
    ].filter((c) => c.useSudo || fs.existsSync(c.path));

    const results = await Promise.all(
      candidates.map(async (item) => {
        try {
          // Usa -x para não cruzar mountpoints e allowNonZeroExit pois du retorna 1 se algum arquivo temporário sumir durante a leitura
          const { stdout } = await this.runner.run('du', ['-skx', item.path], {
            useSudo: item.useSudo,
            timeoutMs: 12_000,
            allowNonZeroExit: true,
          });
          const kb = Number.parseInt(stdout.trim().split(/\s+/)[0] ?? '0', 10) || 0;
          return { label: item.label, path: item.path, bytes: kb * 1024 };
        } catch {
          return { label: item.label, path: item.path, bytes: 0 };
        }
      }),
    );

    return results.filter((d) => d.bytes > 0).sort((a, b) => b.bytes - a.bytes);
  }

  private async readContainerImages(): Promise<ContainerImageItem[]> {
    try {
      const { stdout } = await this.runner.run(
        'crictl',
        ['--runtime-endpoint', CRICTL_ENDPOINT, 'images'],
        { useSudo: true, timeoutMs: 10_000 },
      );
      return parseCrictlImagesOutput(stdout);
    } catch {
      return [];
    }
  }
}
