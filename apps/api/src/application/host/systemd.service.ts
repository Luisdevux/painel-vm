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
  SystemdUnitDetails,
  SystemdUnitFileResponse,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeSystemdUnit } from '../../domain/policies/host-validators.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

export function parseSystemctlUnits(stdout: string, unitFilesRaw = ''): SystemdUnit[] {
  const enabledMap = new Map<string, string>();
  for (const line of unitFilesRaw.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2 && (parts[0]!.endsWith('.service') || parts[0]!.endsWith('.timer'))) {
      enabledMap.set(parts[0]!, parts[1]!);
    }
  }

  const units: SystemdUnit[] = [];
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^(\S+\.(?:service|timer))\s+(\S+)\s+(\S+)\s+(\S+)\s*(.*)$/);
    if (!match) continue;

    const name = match[1]!;
    units.push({
      name,
      unitType: name.endsWith('.timer') ? 'timer' : 'service',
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
      const tsRaw = obj.__REALTIME_TIMESTAMP;
      const usec =
        tsRaw !== null && tsRaw !== undefined && tsRaw !== '' ? Number(tsRaw) : Number.NaN;
      const ts = Number.isFinite(usec)
        ? new Date(Math.floor(usec / 1000)).toISOString()
        : new Date().toISOString();
      const unit = String(obj._SYSTEMD_UNIT ?? obj.SYSLOG_IDENTIFIER ?? 'kernel');
      const prioRaw = obj.PRIORITY;
      const prioNum =
        prioRaw !== null && prioRaw !== undefined && prioRaw !== '' ? Number(prioRaw) : null;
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
  private readonly panelServiceFull: string;
  private readonly panelServiceShort: string;

  constructor(
    private readonly runner: CommandRunner,
    panelServiceName = 'vmcontrol.service',
  ) {
    const clean = panelServiceName.trim().toLowerCase() || 'vmcontrol.service';
    this.panelServiceFull = clean.endsWith('.service') ? clean : `${clean}.service`;
    this.panelServiceShort = this.panelServiceFull.replace(/\.service$/, '');
  }

  private isPanelService(unitName: string): boolean {
    const low = unitName.trim().toLowerCase();
    return low === this.panelServiceFull || low === this.panelServiceShort;
  }

  async listUnits(): Promise<SystemdUnit[]> {
    if (process.platform !== 'linux') return [];

    const [unitsRes, filesRes] = await Promise.all([
      this.runner.run(
        'systemctl',
        ['list-units', '--type=service,timer', '--all', '--no-pager', '--no-legend', '--plain'],
        { timeoutMs: 8000 },
      ),
      this.runner
        .run(
          'systemctl',
          ['list-unit-files', '--type=service,timer', '--no-pager', '--no-legend'],
          { timeoutMs: 8000 },
        )
        .catch(() => ({ stdout: '', stderr: '' })),
    ]);

    return parseSystemctlUnits(unitsRes.stdout, filesRes.stdout);
  }

  async getUnitDetails(unit: string): Promise<SystemdUnitDetails> {
    const safeUnit = assertSafeSystemdUnit(unit);
    if (process.platform !== 'linux') {
      return {
        name: safeUnit,
        activeState: 'active',
        subState: 'running',
        mainPid: 1234,
        memoryCurrentBytes: 64 * 1024 * 1024,
        cpuUsageNsec: null,
        activeEnterTimestamp: new Date().toISOString(),
        nextElapseTimestamp: null,
        lastTriggerTimestamp: null,
        fragmentPath: `/etc/systemd/system/${safeUnit}`,
      };
    }

    const { stdout } = await this.runner.run(
      'systemctl',
      [
        'show',
        safeUnit,
        '--no-pager',
        '--property=ActiveState,SubState,MainPID,MemoryCurrent,CPUUsageNSec,ActiveEnterTimestamp,NextElapseUSecRealtime,LastTriggerUSec,FragmentPath',
      ],
      { timeoutMs: 6000 },
    );

    const props = new Map<string, string>();
    for (const line of stdout.split('\n')) {
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      props.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
    }

    const parseNum = (key: string): number | null => {
      const raw = props.get(key);
      if (!raw || raw === '[not set]' || raw === 'infinity') return null;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 && n < Number.MAX_SAFE_INTEGER ? n : null;
    };
    const parseStr = (key: string): string | null => {
      const raw = props.get(key)?.trim();
      return raw && raw !== 'n/a' && raw !== '[not set]' ? raw : null;
    };

    return {
      name: safeUnit,
      activeState: props.get('ActiveState') || 'unknown',
      subState: props.get('SubState') || 'unknown',
      mainPid: parseNum('MainPID'),
      memoryCurrentBytes: parseNum('MemoryCurrent'),
      cpuUsageNsec: parseNum('CPUUsageNSec'),
      activeEnterTimestamp: parseStr('ActiveEnterTimestamp'),
      nextElapseTimestamp: parseStr('NextElapseUSecRealtime'),
      lastTriggerTimestamp: parseStr('LastTriggerUSec'),
      fragmentPath: parseStr('FragmentPath'),
    };
  }

  async performAction(unit: string, action: SystemdAction): Promise<void> {
    const safeUnit = assertSafeSystemdUnit(unit);
    if (
      (PROTECTED_STOP_UNITS.has(safeUnit.toLowerCase()) || this.isPanelService(safeUnit)) &&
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
        editable: !this.isPanelService(fullName),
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
      editable: !this.isPanelService(fullName) && !PROTECTED_DELETE_UNITS.has(fullName.toLowerCase()),
    };
  }

  async saveUnitFile(body: SaveSystemdUnitBody): Promise<SystemdUnitFileResponse> {
    const safeName = assertSafeSystemdUnit(body.name);
    if (!safeName.endsWith('.service') && !safeName.endsWith('.timer')) {
      throw new ValidationError('O nome da unit deve terminar com .service ou .timer.');
    }
    if (this.isPanelService(safeName) || PROTECTED_DELETE_UNITS.has(safeName.toLowerCase())) {
      throw new ForbiddenError(`${safeName} é protegido contra edição manual direta.`);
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
    if (!safeName.endsWith('.service') && !safeName.endsWith('.timer')) {
      throw new ValidationError('Apenas units .service ou .timer podem ser excluídas.');
    }
    if (PROTECTED_DELETE_UNITS.has(safeName.toLowerCase()) || this.isPanelService(safeName)) {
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
