import { spawn } from 'node:child_process';
import os from 'node:os';
import type {
  CreateCronJobBody,
  CronJob,
  CronListResponse,
  CronRunResult,
} from '@vmcontrol/shared';
import { NotFoundError } from '../../domain/errors/app-error.js';
import {
  assertSafeCronCommand,
  assertSafeCronSchedule,
} from '../../domain/policies/host-validators.js';
import { buildSafeSubprocessEnv, type CommandRunner } from '../../infrastructure/os/command-runner.js';

const CRON_NUM_FIELD = '[0-9*,/-]+';
const CRON_MON_NAME = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)';
const CRON_DOW_NAME = '(?:sun|mon|tue|wed|thu|fri|sat)';
const CRON_MON_FIELD = `(?:${CRON_NUM_FIELD}|${CRON_MON_NAME}(?:-${CRON_MON_NAME})?(?:,${CRON_MON_NAME}(?:-${CRON_MON_NAME})?)*)`;
const CRON_DOW_FIELD = `(?:${CRON_NUM_FIELD}|${CRON_DOW_NAME}(?:-${CRON_DOW_NAME})?(?:,${CRON_DOW_NAME}(?:-${CRON_DOW_NAME})?)*)`;
const CRON_LINE_RE = new RegExp(
  `^(#\\s*)?((?:@(?:reboot|yearly|annually|monthly|weekly|daily|midnight|hourly))|(?:${CRON_NUM_FIELD}\\s+${CRON_NUM_FIELD}\\s+${CRON_NUM_FIELD}\\s+${CRON_MON_FIELD}\\s+${CRON_DOW_FIELD}))\\s+(.+)$`,
  'i',
);

export function parseCrontabLines(raw: string): CronJob[] {
  const lines = raw.split('\n');
  const jobs: CronJob[] = [];
  let pendingComment: string | null = null;

  lines.forEach((origLine, idx) => {
    const trimmed = origLine.trim();
    if (!trimmed) {
      pendingComment = null;
      return;
    }

    // Linha de definição de variável (ex: SHELL=/bin/bash)
    if (!trimmed.startsWith('#') && /^[A-Z_][A-Z0-9_]*=/.test(trimmed)) {
      pendingComment = null;
      return;
    }

    const match = trimmed.match(CRON_LINE_RE);
    if (match) {
      const isDisabled = Boolean(match[1]);
      const schedule = match[2]!.trim();
      const command = match[3]!.trim();
      jobs.push({
        index: idx,
        schedule,
        command,
        enabled: !isDisabled,
        comment: pendingComment,
        raw: origLine,
      });
      pendingComment = null;
      return;
    }

    if (trimmed.startsWith('#')) {
      const cleanComment = trimmed.replace(/^#+\s*/, '').trim();
      if (cleanComment) pendingComment = cleanComment;
    }
  });

  return jobs;
}

export class CronService {
  constructor(private readonly runner: CommandRunner) {}

  private async readRawCrontab(): Promise<string> {
    if (process.platform !== 'linux') return '';
    try {
      const { stdout } = await this.runner.run('crontab', ['-l'], { timeoutMs: 5000 });
      return stdout;
    } catch {
      // Usuário sem crontab configurado retorna exit code 1 ("no crontab for ubuntu")
      return '';
    }
  }

  private async writeRawCrontab(content: string): Promise<void> {
    if (process.platform !== 'linux') return;
    const normalized = content.endsWith('\n') ? content : `${content}\n`;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const child = spawn('crontab', ['-'], {
        stdio: ['pipe', 'ignore', 'pipe'],
        env: buildSafeSubprocessEnv(),
      });
      let stderr = '';
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGTERM');
        reject(new Error('Timeout ao gravar crontab (10s).'));
      }, 10_000);
      timer.unref?.();

      child.stdin.on('error', () => {
        // Ignora EPIPE caso o crontab encerre antes de drenar stdin
      });
      child.stderr.on('data', (d: Buffer) => {
        stderr += d.toString('utf8');
      });
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `crontab falhou com código ${code}`));
      });
      child.stdin.write(normalized, 'utf8');
      child.stdin.end();
    });
  }

  async list(): Promise<CronListResponse> {
    const raw = await this.readRawCrontab();
    let user = process.env.USER ?? 'linux';
    try {
      user = os.userInfo().username || user;
    } catch {
      // fallback
    }
    return {
      user,
      jobs: parseCrontabLines(raw),
    };
  }

  async create(body: CreateCronJobBody): Promise<CronListResponse> {
    const schedule = assertSafeCronSchedule(body.schedule);
    const command = assertSafeCronCommand(body.command);
    const raw = await this.readRawCrontab();
    const lines = raw ? raw.replace(/\n+$/, '').split('\n') : [];

    if (body.comment?.trim()) {
      lines.push(`# ${body.comment.trim().replace(/[\r\n]/g, ' ')}`);
    }
    const prefix = body.enabled ? '' : '# ';
    lines.push(`${prefix}${schedule} ${command}`);

    await this.writeRawCrontab(lines.join('\n'));
    return this.list();
  }

  async toggle(index: number, enabled: boolean): Promise<CronListResponse> {
    const raw = await this.readRawCrontab();
    const lines = raw.split('\n');
    const jobs = parseCrontabLines(raw);
    const target = jobs.find((j) => j.index === index);
    if (!target) throw new NotFoundError('Cron job não encontrado.');

    lines[index] = `${enabled ? '' : '# '}${target.schedule} ${target.command}`;
    await this.writeRawCrontab(lines.join('\n'));
    return this.list();
  }

  async update(index: number, body: CreateCronJobBody): Promise<CronListResponse> {
    const schedule = assertSafeCronSchedule(body.schedule);
    const command = assertSafeCronCommand(body.command);
    const raw = await this.readRawCrontab();
    const lines = raw.split('\n');
    const jobs = parseCrontabLines(raw);
    const target = jobs.find((j) => j.index === index);
    if (!target) throw new NotFoundError('Cron job não encontrado.');

    const cleanComment = body.comment?.trim().replace(/[\r\n]/g, ' ') || null;
    lines[index] = `${body.enabled ? '' : '# '}${schedule} ${command}`;

    const prevLine = index > 0 ? (lines[index - 1]?.trim() ?? '') : '';
    const hasPrevComment =
      Boolean(target.comment) && index > 0 && prevLine.startsWith('#') && !CRON_LINE_RE.test(prevLine);

    if (cleanComment) {
      if (hasPrevComment) {
        lines[index - 1] = `# ${cleanComment}`;
      } else {
        lines.splice(index, 0, `# ${cleanComment}`);
      }
    } else if (hasPrevComment) {
      lines.splice(index - 1, 1);
    }

    await this.writeRawCrontab(lines.join('\n'));
    return this.list();
  }

  async remove(index: number): Promise<CronListResponse> {
    const raw = await this.readRawCrontab();
    const lines = raw.split('\n');
    const jobs = parseCrontabLines(raw);
    const target = jobs.find((j) => j.index === index);
    if (!target) throw new NotFoundError('Cron job não encontrado.');

    lines.splice(index, 1);
    // Remove também a linha de comentário associada imediatamente acima, evitando órfãos
    if (target.comment && index > 0) {
      const prevLine = lines[index - 1]?.trim() ?? '';
      if (prevLine.startsWith('#') && !CRON_LINE_RE.test(prevLine)) {
        lines.splice(index - 1, 1);
      }
    }
    await this.writeRawCrontab(lines.join('\n'));
    return this.list();
  }

  async runJobByIndex(index: number): Promise<CronRunResult> {
    const raw = await this.readRawCrontab();
    const jobs = parseCrontabLines(raw);
    const target = jobs.find((j) => j.index === index);
    if (!target) throw new NotFoundError('Cron job não encontrado.');

    if (process.platform !== 'linux') {
      return {
        ok: true,
        exitCode: 0,
        stdout: `[dev] Simulando execução de: ${target.command}`,
        stderr: '',
        durationMs: 5,
      };
    }

    // Extrai variáveis de ambiente declaradas no topo do crontab (ex: PATH, SHELL)
    const cronEnv: Record<string, string> = {};
    for (const rawLine of raw.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const envMatch = trimmed.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (envMatch) {
        const val = envMatch[2]!.trim().replace(/^["']|["']$/g, '');
        cronEnv[envMatch[1]!] = val;
      }
    }
    const safeShell =
      cronEnv.SHELL === '/bin/bash' || cronEnv.SHELL === '/usr/bin/bash' ? cronEnv.SHELL : '/bin/sh';

    const started = performance.now();
    return new Promise<CronRunResult>((resolve) => {
      let settled = false;
      const done = (result: CronRunResult) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };

      const child = spawn(safeShell, ['-c', target.command], {
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 120_000,
        env: buildSafeSubprocessEnv(cronEnv),
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d: Buffer) => {
        if (stdout.length < 64_000) stdout += d.toString('utf8');
      });
      child.stderr.on('data', (d: Buffer) => {
        if (stderr.length < 32_000) stderr += d.toString('utf8');
      });
      child.on('error', (err) => {
        done({
          ok: false,
          exitCode: 1,
          stdout: stdout.trim(),
          stderr: err.message,
          durationMs: Math.round(performance.now() - started),
        });
      });
      child.on('close', (code) => {
        const exitCode = code ?? 1;
        done({
          ok: exitCode === 0,
          exitCode,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          durationMs: Math.round(performance.now() - started),
        });
      });
    });
  }
}
