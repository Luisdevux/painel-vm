import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  JournalEntry,
  JournalQuery,
  JournalResponse,
  SaveSystemdUnitBody,
  SystemdAction,
  SystemdUnit,
  SystemdUnitFileResponse,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeSystemdUnit } from '../../domain/policies/host-validators.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

export function parseSystemctlUnits(stdout: string, unitFilesRaw = ''): SystemdUnit[] {
  const enabledMap = new Map<string, string>();
  for (const line of unitFilesRaw.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2 && parts[0]!.endsWith('.service')) {
      enabledMap.set(parts[0]!, parts[1]!);
    }
  }

  const units: SystemdUnit[] = [];
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\S+\.service)\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!match) continue;

    const name = match[1]!;
    units.push({
      name,
      loadState: match[2]!,
      activeState: match[3]!,
      subState: match[4]!,
      description: match[5]?.trim() || '',
      enabledState: enabledMap.get(name) ?? null,
    });
  }

  return units;
}

export function parseJournalJsonLines(stdout: string): JournalEntry[] {
  const entries: JournalEntry[] = [];
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      const usec = Number(obj.__REALTIME_TIMESTAMP);
      const ts = Number.isFinite(usec)
        ? new Date(Math.floor(usec / 1000)).toISOString()
        : new Date().toISOString();
      const unit = String(obj._SYSTEMD_UNIT ?? obj.SYSLOG_IDENTIFIER ?? 'kernel');
      const prioNum = obj.PRIORITY !== undefined ? Number(obj.PRIORITY) : null;
      const msgRaw = obj.MESSAGE;
      const message =
        typeof msgRaw === 'string'
          ? msgRaw
          : Array.isArray(msgRaw)
            ? Buffer.from(msgRaw as number[]).toString('utf8')
            : '';
      entries.push({
        ts,
        unit,
        priority: Number.isFinite(prioNum) ? prioNum : null,
        message,
      });
    } catch {
      // Ignora linha malformada
    }
  }
  return entries;
}

const PROTECTED_STOP_UNITS = new Set([
  'vmcontrol.service',
  'vmcontrol',
  'cloudflared.service',
  'cloudflared',
  'ssh.service',
  'ssh',
  'sshd.service',
  'sshd',
  'docker.service',
  'docker',
  'containerd.service',
  'containerd',
]);

const PROTECTED_DELETE_UNITS = new Set([
  ...PROTECTED_STOP_UNITS,
  'k3s.service',
  'k3s',
]);

export class SystemdService {
  constructor(private readonly runner: CommandRunner) {}

  async listUnits(): Promise<SystemdUnit[]> {
    if (process.platform !== 'linux') return [];

    const [unitsRes, filesRes] = await Promise.all([
      this.runner.run(
        'systemctl',
        ['list-units', '--type=service', '--all', '--no-pager', '--no-legend', '--plain'],
        { timeoutMs: 8000 },
      ),
      this.runner
        .run('systemctl', ['list-unit-files', '--type=service', '--no-pager', '--no-legend'], {
          timeoutMs: 8000,
        })
        .catch(() => ({ stdout: '', stderr: '' })),
    ]);

    return parseSystemctlUnits(unitsRes.stdout, filesRes.stdout);
  }

  async performAction(unit: string, action: SystemdAction): Promise<void> {
    const safeUnit = assertSafeSystemdUnit(unit);
    if (
      PROTECTED_STOP_UNITS.has(safeUnit.toLowerCase()) &&
      (action === 'stop' || action === 'disable')
    ) {
      throw new ForbiddenError(
        `Por segurança anti-lockout, não é permitido parar ou desabilitar ${safeUnit} pelo painel (use restart se necessário).`,
      );
    }
    if (process.platform !== 'linux') return;

    await this.runner.run('systemctl', [action, safeUnit], { useSudo: true, timeoutMs: 20_000 });
  }

  async getUnitFile(unit: string): Promise<SystemdUnitFileResponse> {
    const safeUnit = assertSafeSystemdUnit(unit);
    const fullName =
      safeUnit.endsWith('.service') || safeUnit.endsWith('.timer') ? safeUnit : `${safeUnit}.service`;

    if (process.platform !== 'linux') {
      return {
        name: fullName,
        path: `/etc/systemd/system/${fullName}`,
        content: `[Unit]\nDescription=${fullName}\n\n[Service]\nExecStart=/usr/bin/true\n`,
        isCustom: true,
        editable: fullName !== 'vmcontrol.service',
      };
    }

    const customPath = `/etc/systemd/system/${fullName}`;
    const isCustom = fs.existsSync(customPath);
    const { stdout, exitCode } = await this.runner.run('systemctl', ['cat', fullName], {
      useSudo: true,
      timeoutMs: 8000,
      allowNonZeroExit: true,
    });
    if ((exitCode ?? 0) !== 0 && !isCustom) {
      throw new NotFoundError(`Unit file não encontrada: ${fullName}`);
    }
    const cleanedCat = stdout.replace(/^#\s+\/.*\n/, '');
    const content =
      cleanedCat.trim().length > 0
        ? cleanedCat
        : isCustom
          ? fs.readFileSync(customPath, 'utf8')
          : '';

    return {
      name: fullName,
      path: isCustom ? customPath : null,
      content,
      isCustom,
      editable: fullName !== 'vmcontrol.service',
    };
  }

  async saveUnitFile(body: SaveSystemdUnitBody): Promise<SystemdUnitFileResponse> {
    const safeName = assertSafeSystemdUnit(body.name);
    if (!safeName.endsWith('.service') && !safeName.endsWith('.timer')) {
      throw new ValidationError('O nome da unit deve terminar com .service ou .timer.');
    }
    if (safeName === 'vmcontrol.service') {
      throw new ForbiddenError('vmcontrol.service é protegido contra edição manual direta.');
    }
    if (body.content.includes('\0')) {
      throw new ValidationError('Conteúdo inválido.');
    }

    const targetPath = `/etc/systemd/system/${safeName}`;
    if (process.platform === 'linux') {
      const tmpPath = path.join(os.tmpdir(), `vmcontrol-unit-${crypto.randomUUID()}.unit`);
      try {
        fs.writeFileSync(tmpPath, body.content, { encoding: 'utf8', mode: 0o644 });
        await this.runner.run('cp', [tmpPath, targetPath], { useSudo: true, timeoutMs: 8000 });
        await this.runner.run('chmod', ['0644', targetPath], { useSudo: true, timeoutMs: 5000 });
      } finally {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // noop
        }
      }
      await this.runner.run('systemctl', ['daemon-reload'], { useSudo: true, timeoutMs: 15_000 });
      if (body.enableNow) {
        await this.runner.run('systemctl', ['enable', '--now', safeName], {
          useSudo: true,
          timeoutMs: 20_000,
        });
      }
    }

    return {
      name: safeName,
      path: targetPath,
      content: body.content,
      isCustom: true,
      editable: true,
    };
  }

  async deleteUnitFile(unit: string): Promise<void> {
    const safeName = assertSafeSystemdUnit(unit);
    if (PROTECTED_DELETE_UNITS.has(safeName.toLowerCase())) {
      throw new ForbiddenError(`Unit crítica protegida contra exclusão: ${safeName}`);
    }
    const targetPath = `/etc/systemd/system/${safeName}`;
    if (process.platform !== 'linux') return;
    if (!fs.existsSync(targetPath)) {
      throw new NotFoundError('Apenas units customizadas em /etc/systemd/system/ podem ser excluídas.');
    }
    await this.runner
      .run('systemctl', ['disable', '--now', safeName], {
        useSudo: true,
        timeoutMs: 15_000,
        allowNonZeroExit: true,
      })
      .catch(() => undefined);
    await this.runner.run('unlink', [targetPath], { useSudo: true, timeoutMs: 5000 });
    await this.runner.run('systemctl', ['daemon-reload'], { useSudo: true, timeoutMs: 15_000 });
  }

  async readJournal(query: JournalQuery): Promise<JournalResponse> {
    const safeUnit = query.unit?.trim() ? assertSafeSystemdUnit(query.unit) : null;
    if (process.platform !== 'linux') {
      return { unit: safeUnit, entries: [] };
    }

    const args = ['-n', String(query.lines), '--no-pager', '-o', 'json'];
    if (safeUnit) {
      args.push('-u', safeUnit);
    }
    if (query.priority === 'err') args.push('-p', '0..3');
    else if (query.priority === 'warning') args.push('-p', '0..4');
    else if (query.priority === 'info') args.push('-p', '0..6');

    const { stdout } = await this.runner.run('journalctl', args, { useSudo: true, timeoutMs: 10_000 });
    return {
      unit: safeUnit,
      entries: parseJournalJsonLines(stdout),
    };
  }
}
