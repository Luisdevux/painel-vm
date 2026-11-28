import type { JournalEntry, JournalQuery, JournalResponse, SystemdAction, SystemdUnit } from '@vmcontrol/shared';
import { ForbiddenError } from '../../domain/errors/app-error.js';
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
    if ((safeUnit === 'vmcontrol.service' || safeUnit === 'vmcontrol') && action === 'stop') {
      throw new ForbiddenError(
        'Por segurança, não é permitido parar o próprio vmcontrol.service pelo painel (use restart).',
      );
    }
    if (process.platform !== 'linux') return;

    await this.runner.run('systemctl', [action, safeUnit], { useSudo: true, timeoutMs: 20_000 });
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
