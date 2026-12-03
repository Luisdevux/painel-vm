import fs from 'node:fs';
import os from 'node:os';
import type {
  AptPackage,
  AptSearchItem,
  AptStatusResponse,
  CommandOutputResponse,
} from '@vmcontrol/shared';
import { ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeAptPackageName } from '../../domain/policies/host-validators.js';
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
      return {
        upgradableCount: 0,
        securityCount: 0,
        packages: [],
        rebootRequired: false,
        rebootRequiredPackages: [],
        checkedAt,
      };
    }

    const rebootRequired = fs.existsSync('/var/run/reboot-required');
    let rebootRequiredPackages: string[] = [];
    if (rebootRequired && fs.existsSync('/var/run/reboot-required.pkgs')) {
      try {
        rebootRequiredPackages = fs
          .readFileSync('/var/run/reboot-required.pkgs', 'utf8')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
      } catch {
        rebootRequiredPackages = [];
      }
    }

    try {
      const { stdout } = await this.runner.run('apt', ['list', '--upgradable'], { timeoutMs: 15_000 });
      const packages = parseAptUpgradable(stdout);
      return {
        upgradableCount: packages.length,
        securityCount: packages.filter((p) => p.isSecurity).length,
        packages,
        rebootRequired,
        rebootRequiredPackages,
        checkedAt,
      };
    } catch {
      return {
        upgradableCount: 0,
        securityCount: 0,
        packages: [],
        rebootRequired,
        rebootRequiredPackages,
        checkedAt,
      };
    }
  }

  async runAptAction(
    action: 'update' | 'upgrade' | 'autoremove' | 'clean' | 'fix-broken',
  ): Promise<CommandOutputResponse> {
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
      'fix-broken': ['-y', '-f', 'install'],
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

  async searchPackages(query: string): Promise<AptSearchItem[]> {
    const q = query.trim();
    if (q.length < 2 || q.length > 64 || q.startsWith('-') || !/^[a-zA-Z0-9._+-]+$/.test(q)) {
      throw new ValidationError('Termo de busca APT inválido (mín. 2 caracteres alfanuméricos).');
    }
    if (process.platform !== 'linux') {
      return [
        { name: q.toLowerCase(), description: `[dev] Pacote simulado para "${q}"`, installed: false },
      ];
    }

    const { stdout } = await this.runner.run('apt-cache', ['search', '--names-only', '--', q], {
      timeoutMs: 10_000,
      allowNonZeroExit: true,
    });
    const rawItems = stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 40)
      .map((line) => {
        const sepIdx = line.indexOf(' - ');
        return {
          name: sepIdx > 0 ? line.slice(0, sepIdx).trim() : line,
          description: sepIdx > 0 ? line.slice(sepIdx + 3).trim() : '',
        };
      });

    if (rawItems.length === 0) return [];

    // Verifica quais pacotes estão instalados via dpkg-query
    const installedSet = new Set<string>();
    try {
      const { stdout: dpkgOut } = await this.runner.run(
        'dpkg-query',
        ['-W', '-f=${Package}\t${db:Status-Abbrev}\n', ...rawItems.map((i) => i.name)],
        { timeoutMs: 8000, allowNonZeroExit: true },
      );
      for (const line of dpkgOut.split('\n')) {
        const [pkg, st] = line.trim().split('\t');
        if (pkg && st?.startsWith('ii')) installedSet.add(pkg);
      }
    } catch {
      // noop
    }

    return rawItems.map((item) => ({
      ...item,
      installed: installedSet.has(item.name),
    }));
  }

  async installPackages(packages: string[]): Promise<CommandOutputResponse> {
    const safePkgs = packages.map((p) => assertSafeAptPackageName(p, 'install'));
    const started = performance.now();
    if (process.platform !== 'linux') {
      return { ok: true, output: `[dev] apt-get install ${safePkgs.join(' ')}`, durationMs: 10 };
    }
    const { stdout, stderr } = await this.runner.run(
      'apt-get',
      [
        'install',
        '-y',
        '-o',
        'Dpkg::Options::=--force-confdef',
        '-o',
        'Dpkg::Options::=--force-confold',
        ...safePkgs,
      ],
      {
        useSudo: true,
        timeoutMs: 240_000,
        extraEnv: { DEBIAN_FRONTEND: 'noninteractive', NEEDRESTART_MODE: 'l' },
      },
    );
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || 'Instalação concluída.',
      durationMs: Math.round(performance.now() - started),
    };
  }

  async removePackages(packages: string[]): Promise<CommandOutputResponse> {
    const safePkgs = packages.map((p) => assertSafeAptPackageName(p, 'remove'));
    const started = performance.now();
    if (process.platform !== 'linux') {
      return { ok: true, output: `[dev] apt-get remove ${safePkgs.join(' ')}`, durationMs: 10 };
    }
    const { stdout, stderr } = await this.runner.run('apt-get', ['remove', '-y', ...safePkgs], {
      useSudo: true,
      timeoutMs: 180_000,
      extraEnv: { DEBIAN_FRONTEND: 'noninteractive', NEEDRESTART_MODE: 'l' },
    });
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || 'Remoção concluída.',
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
