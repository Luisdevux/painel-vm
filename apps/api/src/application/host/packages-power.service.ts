import os from 'node:os';
import type {
  AptPackage,
  AptStatusResponse,
  CommandOutputResponse,
} from '@vmcontrol/shared';
import { ValidationError } from '../../domain/errors/app-error.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

export function parseAptUpgradable(stdout: string): AptPackage[] {
  const lines = stdout.split('\n');
  const packages: AptPackage[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('Listing') || !line.includes('upgradable from')) continue;
    // Exemplo: openssl/noble-updates,noble-security 3.0.13-0ubuntu3.4 arm64 [upgradable from: 3.0.13-0ubuntu3.3]
    const match = line.match(/^([^/\s]+)\/(\S+)\s+(\S+)\s+(\S+)\s+\[upgradable from:\s+([^\]]+)\]/);
    if (!match) continue;

    const repo = match[2]!;
    packages.push({
      name: match[1]!,
      repo,
      newVersion: match[3]!,
      architecture: match[4]!,
      currentVersion: match[5]!,
      isSecurity: repo.toLowerCase().includes('security'),
    });
  }

  return packages;
}

export class PackagesPowerService {
  constructor(private readonly runner: CommandRunner) {}

  async getAptStatus(): Promise<AptStatusResponse> {
    const checkedAt = new Date().toISOString();
    if (process.platform !== 'linux') {
      return { upgradableCount: 0, securityCount: 0, packages: [], checkedAt };
    }

    try {
      const { stdout } = await this.runner.run('apt', ['list', '--upgradable'], { timeoutMs: 15_000 });
      const packages = parseAptUpgradable(stdout);
      return {
        upgradableCount: packages.length,
        securityCount: packages.filter((p) => p.isSecurity).length,
        packages,
        checkedAt,
      };
    } catch {
      return { upgradableCount: 0, securityCount: 0, packages: [], checkedAt };
    }
  }

  async runAptAction(action: 'update' | 'upgrade' | 'autoremove' | 'clean'): Promise<CommandOutputResponse> {
    const started = performance.now();
    if (process.platform !== 'linux') {
      return {
        ok: true,
        output: `[dev] apt-get ${action} simulado fora do Linux.`,
        durationMs: 10,
      };
    }

    const argsMap: Record<typeof action, string[]> = {
      update: ['update'],
      upgrade: [
        '-y',
        '-o',
        'Dpkg::Options::=--force-confdef',
        '-o',
        'Dpkg::Options::=--force-confold',
        'upgrade',
      ],
      autoremove: ['-y', 'autoremove'],
      clean: ['clean'],
    };

    const { stdout, stderr } = await this.runner.run('apt-get', argsMap[action], {
      useSudo: true,
      timeoutMs: 180_000,
      extraEnv: {
        DEBIAN_FRONTEND: 'noninteractive',
        NEEDRESTART_MODE: 'l',
      },
    });

    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || `apt-get ${action} concluído.`,
      durationMs: Math.round(performance.now() - started),
    };
  }

  async rebootHost(confirmHostname: string): Promise<{ scheduled: boolean; message: string }> {
    const actualHostname = os.hostname();
    if (confirmHostname.trim() !== actualHostname) {
      throw new ValidationError(
        `Confirmação inválida: digite exatamente "${actualHostname}" para reiniciar a VM.`,
      );
    }

    if (process.platform !== 'linux') {
      return {
        scheduled: false,
        message: `[dev] Reboot validado para ${actualHostname} (não executado fora do Linux).`,
      };
    }

    // Dispara reboot com atraso curto via timer para que a resposta HTTP retorne antes de encerrar
    setTimeout(() => {
      void this.runner.run('reboot', [], { useSudo: true, timeoutMs: 5000 }).catch(() => {});
    }, 1200);

    return {
      scheduled: true,
      message: `Reinicialização da VM (${actualHostname}) iniciada. Aguarde ~45 segundos e atualize a página.`,
    };
  }
}
