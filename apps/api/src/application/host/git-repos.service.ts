import fs from 'node:fs';
import path from 'node:path';
import type {
  ChangelogGroup,
  CloneGitRepoBody,
  CommandOutputResponse,
  GitCommit,
  GitRepoDetailsResponse,
  GitRepoSummary,
  SelfUpdateStatusResponse,
  SelfUpdateTriggerResponse,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeHealthCheckUrl, assertSafeResolvedUrl } from '../../domain/policies/url-policy.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

const SAFE_GIT_URL_RE = /^(https:\/\/|git@)[a-zA-Z0-9._:@/-]+$/;

export function sanitizeGitRemoteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.username || parsed.password) {
        parsed.username = '';
        parsed.password = '';
        return parsed.toString();
      }
    } catch {
      return trimmed.replace(/\/\/[^@/]+@/, '//***@');
    }
  }
  return trimmed;
}

function parseGitLogLines(stdout: string): GitCommit[] {
  return stdout
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [hash = '', shortHash = '', author = '', date = '', ...rest] = line.split('\x1f');
      return {
        hash,
        shortHash,
        author,
        date,
        subject: rest.join(' '),
      };
    })
    .filter((c) => c.hash.length >= 7);
}

function parseBranchNames(stdout: string): string[] {
  const names = new Set<string>();
  for (const raw of stdout.split('\n')) {
    const ref = raw.trim();
    if (!ref || ref === 'refs/remotes/origin/HEAD') continue;
    if (ref.startsWith('refs/heads/')) {
      names.add(ref.slice('refs/heads/'.length));
    } else if (ref.startsWith('refs/remotes/origin/')) {
      names.add(ref.slice('refs/remotes/origin/'.length));
    }
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b));
}

function groupCommitsForChangelog(commits: GitCommit[]): ChangelogGroup[] {
  if (commits.length === 0) return [];
  const buckets: Record<string, GitCommit[]> = {
    Novidades: [],
    'Correções': [],
    'Segurança & Infra': [],
    'Documentação & Outros': [],
  };

  for (const c of commits) {
    const subj = c.subject.trim().toLowerCase();
    if (subj.startsWith('feat')) {
      buckets['Novidades']!.push(c);
    } else if (subj.startsWith('fix')) {
      buckets['Correções']!.push(c);
    } else if (
      subj.startsWith('sec') ||
      subj.startsWith('perf') ||
      subj.startsWith('refactor') ||
      subj.startsWith('ci') ||
      subj.startsWith('build')
    ) {
      buckets['Segurança & Infra']!.push(c);
    } else {
      buckets['Documentação & Outros']!.push(c);
    }
  }

  return Object.entries(buckets)
    .filter(([, list]) => list.length > 0)
    .map(([category, list]) => ({ category, commits: list }));
}

export class GitReposService {
  private readonly rootReal: string;
  private readonly selfRepoReal: string;
  private readonly panelServiceName: string;

  constructor(
    aplicacoesRoot: string,
    repoRoot: string,
    private readonly runner: CommandRunner,
    panelServiceName = 'vmcontrol.service',
  ) {
    this.rootReal = fs.existsSync(aplicacoesRoot)
      ? fs.realpathSync(aplicacoesRoot)
      : path.resolve(aplicacoesRoot);
    this.selfRepoReal = fs.existsSync(repoRoot) ? fs.realpathSync(repoRoot) : path.resolve(repoRoot);
    const clean = panelServiceName.trim() || 'vmcontrol.service';
    this.panelServiceName = clean.endsWith('.service') ? clean : `${clean}.service`;
  }

  private discoverRepoDirs(): Array<{ name: string; absPath: string; relativePath: string }> {
    const found = new Map<string, { name: string; absPath: string; relativePath: string }>();

    const scan = (dir: string, depth: number) => {
      if (depth > 2 || !fs.existsSync(dir)) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      if (entries.some((e) => e.name === '.git')) {
        const real = fs.realpathSync(dir);
        const rel = path.relative(this.rootReal, real) || path.basename(real);
        const name = rel.replace(/\\/g, '/').replace(/\//g, '__');
        found.set(real, { name, absPath: real, relativePath: rel.replace(/\\/g, '/') });
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        scan(path.join(dir, entry.name), depth + 1);
      }
    };

    scan(this.rootReal, 0);
    if (fs.existsSync(path.join(this.selfRepoReal, '.git')) && !found.has(this.selfRepoReal)) {
      const name = path.basename(this.selfRepoReal);
      found.set(this.selfRepoReal, { name, absPath: this.selfRepoReal, relativePath: name });
    }
    return Array.from(found.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  private resolveRepo(name: string): { name: string; absPath: string; relativePath: string } {
    const found = this.discoverRepoDirs().find((r) => r.name === name || r.relativePath === name);
    if (!found) {
      throw new NotFoundError(`Repositório Git não encontrado: ${name}`);
    }
    return found;
  }

  private async runGit(repoDir: string, args: string[], timeoutMs = 30_000): Promise<string> {
    const { stdout } = await this.runner.run('git', ['-C', repoDir, ...args], { timeoutMs });
    return stdout;
  }

  private async buildSummary(entry: {
    name: string;
    absPath: string;
    relativePath: string;
  }): Promise<GitRepoSummary> {
    const [branchRaw, remoteRaw, statusRaw, logRaw] = await Promise.all([
      this.runGit(entry.absPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'detached'),
      this.runGit(entry.absPath, ['remote', 'get-url', 'origin']).catch(() => ''),
      this.runGit(entry.absPath, ['status', '--porcelain=v1', '-b']).catch(() => ''),
      this.runGit(entry.absPath, ['log', '-n', '1', '--format=%H%x1f%h%x1f%an%x1f%cI%x1f%s']).catch(() => ''),
    ]);

    const statusLines = statusRaw.split('\n').filter(Boolean);
    const header = statusLines[0] ?? '';
    const ahead = Number.parseInt(header.match(/ahead (\d+)/)?.[1] ?? '0', 10) || 0;
    const behind = Number.parseInt(header.match(/behind (\d+)/)?.[1] ?? '0', 10) || 0;
    const allDirty = statusLines
      .slice(1)
      .map((l) => l.replace(/\r$/, ''))
      .filter((l) => l.trim().length > 0);
    const modifiedFiles = allDirty.slice(0, 50);

    const lastCommit = parseGitLogLines(logRaw)[0] ?? null;

    return {
      name: entry.name,
      relativePath: entry.relativePath,
      branch: branchRaw.trim() || 'HEAD',
      remoteUrl: sanitizeGitRemoteUrl(remoteRaw) || null,
      ahead,
      behind,
      dirtyCount: allDirty.length,
      modifiedFiles,
      lastCommit,
      isSelfPanel: entry.absPath === this.selfRepoReal,
    };
  }

  async listRepos(): Promise<GitRepoSummary[]> {
    const dirs = this.discoverRepoDirs();
    return Promise.all(dirs.map((d) => this.buildSummary(d)));
  }

  async getRepoDetails(name: string): Promise<GitRepoDetailsResponse> {
    const entry = this.resolveRepo(name);
    const [repo, branchesRaw, commitsRaw, diffRaw] = await Promise.all([
      this.buildSummary(entry),
      this.runGit(entry.absPath, [
        'for-each-ref',
        '--format=%(refname)',
        'refs/heads',
        'refs/remotes/origin',
      ]).catch(() => ''),
      this.runGit(entry.absPath, ['log', '-n', '20', '--format=%H%x1f%h%x1f%an%x1f%cI%x1f%s']).catch(() => ''),
      this.runGit(entry.absPath, ['diff', '--stat', '-p', '--no-color']).catch(() => ''),
    ]);

    return {
      repo,
      branches: parseBranchNames(branchesRaw),
      commits: parseGitLogLines(commitsRaw),
      diff: diffRaw.slice(0, 120_000),
    };
  }

  async fetchRepo(name: string): Promise<CommandOutputResponse> {
    const entry = this.resolveRepo(name);
    const started = performance.now();
    const { stdout, stderr } = await this.runner.run(
      'git',
      ['-C', entry.absPath, 'fetch', '--all', '--prune'],
      { timeoutMs: 45_000 },
    );
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || 'git fetch concluído.',
      durationMs: Math.round(performance.now() - started),
    };
  }

  async pullRepo(name: string, branch?: string): Promise<CommandOutputResponse> {
    const entry = this.resolveRepo(name);
    const started = performance.now();
    const cleanBranch = branch?.trim();
    if (cleanBranch && (cleanBranch.startsWith('-') || !/^[A-Za-z0-9._/-]{1,120}$/.test(cleanBranch))) {
      throw new ValidationError('Nome de branch inválido para git pull.');
    }
    if (cleanBranch) {
      const curRes = await this.runner.run('git', ['-C', entry.absPath, 'rev-parse', '--abbrev-ref', 'HEAD'], {
        timeoutMs: 10_000,
        allowNonZeroExit: true,
      });
      if (curRes.stdout.trim() !== cleanBranch) {
        await this.runner.run('git', ['-C', entry.absPath, 'checkout', cleanBranch], { timeoutMs: 30_000 });
      }
    }
    const pullArgs = cleanBranch
      ? ['-C', entry.absPath, 'pull', '--ff-only', 'origin', cleanBranch]
      : ['-C', entry.absPath, 'pull', '--ff-only'];
    const { stdout, stderr } = await this.runner.run('git', pullArgs, { timeoutMs: 60_000 });
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || 'git pull concluído.',
      durationMs: Math.round(performance.now() - started),
    };
  }

  async checkoutBranch(name: string, branch: string): Promise<CommandOutputResponse> {
    const entry = this.resolveRepo(name);
    if (branch.startsWith('-')) {
      throw new ValidationError('Nome de branch inválido.');
    }
    const started = performance.now();
    const { stdout, stderr } = await this.runner.run(
      'git',
      ['-C', entry.absPath, 'checkout', branch],
      { timeoutMs: 30_000 },
    );
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || `Alternado para ${branch}.`,
      durationMs: Math.round(performance.now() - started),
    };
  }

  async cloneRepo(body: CloneGitRepoBody): Promise<CommandOutputResponse> {
    const url = body.url.trim();
    if (!SAFE_GIT_URL_RE.test(url) || url.includes('..') || url.startsWith('-')) {
      throw new ValidationError('URL de repositório Git inválida (use HTTPS ou git@...).');
    }
    if (url.startsWith('https://')) {
      assertSafeHealthCheckUrl(url, { blockPrivateNetworks: true });
      await assertSafeResolvedUrl(url, { blockPrivateNetworks: true });
    } else if (url.startsWith('git@')) {
      const hostMatch = /^git@([^:/]+):/.exec(url);
      if (!hostMatch?.[1]) {
        throw new ValidationError('Host SSH inválido na URL Git.');
      }
      const probeUrl = `https://${hostMatch[1]}`;
      assertSafeHealthCheckUrl(probeUrl, { blockPrivateNetworks: true });
      await assertSafeResolvedUrl(probeUrl, { blockPrivateNetworks: true });
    }
    const dest = path.resolve(this.rootReal, body.folderName);
    if (!dest.startsWith(this.rootReal + path.sep)) {
      throw new ForbiddenError('Destino fora do diretório de aplicações.');
    }
    if (fs.existsSync(dest)) {
      throw new ValidationError(`Já existe uma pasta chamada "${body.folderName}" em aplicações.`);
    }
    const started = performance.now();
    const args = ['-c', 'http.followRedirects=false', 'clone'];
    const trimmedBranch = body.branch?.trim();
    if (trimmedBranch) {
      if (trimmedBranch.startsWith('-')) throw new ValidationError('Branch inválida.');
      args.push('--branch', trimmedBranch);
    }
    args.push('--', url, dest);
    const { stdout, stderr } = await this.runner.run('git', args, { timeoutMs: 120_000 });
    return {
      ok: true,
      output: [stdout, stderr].filter(Boolean).join('\n').trim() || `Repositório clonado em ${body.folderName}.`,
      durationMs: Math.round(performance.now() - started),
    };
  }

  private getUpdateDir(): string {
    const dir = path.join(this.selfRepoReal, '.vmcontrol', 'update');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  private getUpdateLogPath(): string {
    return path.join(this.getUpdateDir(), 'self-update.log');
  }

  private getServiceUidGid(): { uid: string; gid: string } {
    const uid = typeof process.getuid === 'function' ? String(process.getuid()) : 'ubuntu';
    const gid = typeof process.getgid === 'function' ? String(process.getgid()) : 'ubuntu';
    return { uid, gid };
  }

  private async isUpdateRunning(): Promise<boolean> {
    if (process.platform !== 'linux') return false;
    const { stdout } = await this.runner
      .run(
        'systemctl',
        ['list-units', '--type=service', '--state=running,activating', '--no-legend', 'vmcontrol-self-update*'],
        { timeoutMs: 4000, allowNonZeroExit: true },
      )
      .catch(() => ({ stdout: '' }));
    return stdout.includes('vmcontrol-self-update');
  }

  // --- AUTO-DEPLOY / SELF-UPDATE DO PRÓPRIO PAINEL ---
  async getSelfUpdateStatus(fetchRemote = false): Promise<SelfUpdateStatusResponse> {
    if (fetchRemote) {
      await this.runner
        .run('git', ['-C', this.selfRepoReal, 'fetch', 'origin', '--prune'], {
          timeoutMs: 30_000,
          allowNonZeroExit: true,
        })
        .catch(() => undefined);
    }

    const branch = (
      await this.runGit(this.selfRepoReal, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'main')
    ).trim();
    const headRaw = await this.runGit(this.selfRepoReal, [
      'log',
      '-n',
      '1',
      '--format=%H%x1f%h%x1f%an%x1f%cI%x1f%s',
    ]).catch(() => '');
    const head = parseGitLogLines(headRaw)[0];

    const remoteRef = `origin/${branch}`;
    const remoteHash = (
      await this.runGit(this.selfRepoReal, ['rev-parse', remoteRef]).catch(() => '')
    ).trim() || null;

    const pendingRaw = remoteHash
      ? await this.runGit(this.selfRepoReal, [
          'log',
          `HEAD..${remoteRef}`,
          '--format=%H%x1f%h%x1f%an%x1f%cI%x1f%s',
        ]).catch(() => '')
      : '';
    const pendingCommits = parseGitLogLines(pendingRaw);

    let pendingDiffStat = '';
    let pendingFilesChanged = 0;
    let pendingInsertions = 0;
    let pendingDeletions = 0;
    if (remoteHash && pendingCommits.length > 0) {
      pendingDiffStat = (
        await this.runGit(this.selfRepoReal, ['diff', '--stat', `HEAD..${remoteRef}`]).catch(() => '')
      ).trim();
      const shortStat = (
        await this.runGit(this.selfRepoReal, ['diff', '--shortstat', `HEAD..${remoteRef}`]).catch(() => '')
      ).trim();
      const filesMatch = shortStat.match(/(\d+)\s+files?\s+changed/i);
      const insMatch = shortStat.match(/(\d+)\s+insertions?\(\+\)/i);
      const delMatch = shortStat.match(/(\d+)\s+deletions?\(-\)/i);
      pendingFilesChanged = filesMatch ? Number.parseInt(filesMatch[1]!, 10) : 0;
      pendingInsertions = insMatch ? Number.parseInt(insMatch[1]!, 10) : 0;
      pendingDeletions = delMatch ? Number.parseInt(delMatch[1]!, 10) : 0;
    }

    const changelogGroups = groupCommitsForChangelog(pendingCommits);

    // Depois de voltar uma versão, os commits mais novos continuam visíveis a partir do remoto
    const isBehind =
      Boolean(remoteHash) &&
      pendingCommits.length > 0 &&
      (await this.runGit(this.selfRepoReal, ['merge-base', '--is-ancestor', 'HEAD', remoteRef]).then(
        () => true,
        () => false,
      ));
    const recentRaw = await this.runGit(this.selfRepoReal, [
      'log',
      isBehind ? remoteRef : 'HEAD',
      '-n',
      String(12 + (isBehind ? pendingCommits.length : 0)),
      '--format=%H%x1f%h%x1f%an%x1f%cI%x1f%s',
    ]).catch(() => '');
    const recentCommits = parseGitLogLines(recentRaw);

    const updateRunning = await this.isUpdateRunning();

    let lastLog = '';
    try {
      const logPath = path.join(this.selfRepoReal, '.vmcontrol', 'update', 'self-update.log');
      if (fs.existsSync(logPath)) {
        lastLog = fs.readFileSync(logPath, 'utf8').slice(-30_000);
      }
    } catch {
      // noop
    }

    return {
      branch,
      currentHash: head?.hash ?? '',
      currentShortHash: head?.shortHash ?? '',
      currentSubject: head?.subject ?? '',
      remoteHash,
      behindCount: pendingCommits.length,
      pendingCommits,
      changelogGroups,
      pendingDiffStat,
      pendingFilesChanged,
      pendingInsertions,
      pendingDeletions,
      recentCommits,
      updateRunning,
      lastLog,
      checkedAt: new Date().toISOString(),
    };
  }

  async triggerSelfUpdate(): Promise<SelfUpdateTriggerResponse> {
    const unitName = `vmcontrol-self-update-${Date.now()}`;
    if (process.platform !== 'linux') {
      return {
        started: false,
        unitName,
        message: '[dev] Auto-update via systemd-run só é executado em ambiente Linux na VM.',
      };
    }

    if (await this.isUpdateRunning()) {
      throw new ValidationError('Já existe uma atualização ou rollback do painel em andamento.');
    }

    const scriptPath = path.join(this.selfRepoReal, 'deploy', 'install-or-update.sh');
    if (!fs.existsSync(scriptPath)) {
      throw new NotFoundError('Script deploy/install-or-update.sh não encontrado.');
    }

    const updateLogPath = this.getUpdateLogPath();
    const { uid, gid } = this.getServiceUidGid();

    await this.runner.run(
      'systemd-run',
      [
        `--unit=${unitName}`,
        `--uid=${uid}`,
        `--gid=${gid}`,
        `--working-directory=${this.selfRepoReal}`,
        `--property=StandardOutput=truncate:${updateLogPath}`,
        '--property=StandardError=inherit',
        '--description=VM Control Self-Update',
        '/usr/bin/bash',
        scriptPath,
      ],
      { useSudo: true, timeoutMs: 10_000 },
    );

    return {
      started: true,
      unitName,
      message:
        'Atualização do painel iniciada em background via systemd-run. O serviço será reiniciado automaticamente após o build.',
    };
  }

  async rollbackSelfUpdate(targetCommit: string): Promise<SelfUpdateTriggerResponse> {
    if (!/^[0-9a-f]{7,40}$/i.test(targetCommit)) {
      throw new ValidationError('Hash de commit inválido para rollback.');
    }
    // Confirma que o commit existe localmente
    await this.runGit(this.selfRepoReal, ['cat-file', '-e', `${targetCommit}^{commit}`]);

    const unitName = `vmcontrol-self-update-rb-${Date.now()}`;
    if (process.platform !== 'linux') {
      return {
        started: false,
        unitName,
        message: `[dev] Rollback para ${targetCommit} validado (execução real disponível no Linux).`,
      };
    }

    if (await this.isUpdateRunning()) {
      throw new ValidationError('Já existe uma atualização ou rollback do painel em andamento.');
    }

    const updateDir = this.getUpdateDir();
    const updateLogPath = this.getUpdateLogPath();
    const { uid, gid } = this.getServiceUidGid();

    // Executa git reset --hard DENTRO do script transitório para não corromper o repo caso systemd-run falhe
    const rebuildScript = path.join(updateDir, `${unitName}.sh`);
    fs.writeFileSync(
      rebuildScript,
      [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'trap \'rm -f "$0"\' EXIT',
        `cd "${this.selfRepoReal}"`,
        'export NVM_DIR="${HOME:-/root}/.nvm"',
        'set +u; [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"; set -u',
        `git reset --hard "${targetCommit}"`,
        'echo "↩️ [rollback] Reinstalando dependências e recompilando commit $(git rev-parse --short HEAD)..."',
        'npm ci --no-audit --no-fund || npm install --no-audit --no-fund --no-save',
        'npm run build',
        `if [ "$(id -u)" -eq 0 ]; then systemctl restart "${this.panelServiceName}"; else sudo systemctl restart "${this.panelServiceName}"; fi`,
        'echo "✅ [rollback] Concluído!"',
      ].join('\n'),
      { encoding: 'utf8', mode: 0o700 },
    );

    try {
      await this.runner.run(
        'systemd-run',
        [
          `--unit=${unitName}`,
          `--uid=${uid}`,
          `--gid=${gid}`,
          `--working-directory=${this.selfRepoReal}`,
          `--property=StandardOutput=truncate:${updateLogPath}`,
          '--property=StandardError=inherit',
          '--description=VM Control Rollback',
          '/usr/bin/bash',
          rebuildScript,
        ],
        { useSudo: true, timeoutMs: 10_000 },
      );
    } catch (err) {
      try {
        if (fs.existsSync(rebuildScript)) fs.unlinkSync(rebuildScript);
      } catch {
        // noop
      }
      throw err;
    }

    return {
      started: true,
      unitName,
      message: `Rollback para ${targetCommit.slice(0, 7)} iniciado. Recompilando e reiniciando ${this.panelServiceName}...`,
    };
  }
}
