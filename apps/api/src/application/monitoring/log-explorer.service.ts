import fs from 'node:fs';
import path from 'node:path';
import type {
  UnifiedLogEntry,
  UnifiedLogLevel,
  UnifiedLogQueryBody,
  UnifiedLogQueryResponse,
  UnifiedLogSourceItem,
  UnifiedLogSourcesResponse,
  UnifiedLogSourceStat,
} from '@vmcontrol/shared';
import { ForbiddenError, ValidationError } from '../../domain/errors/app-error.js';
import {
  assertValidDockerId,
  DockerLogDemuxer,
} from '../../domain/policies/docker-validators.js';
import { assertSafeSystemdUnit } from '../../domain/policies/host-validators.js';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import type { DockerEngineClient } from '../../infrastructure/docker/docker-client.js';
import type { DockerService } from '../docker/docker.service.js';
import type { SystemdService } from '../host/systemd.service.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';

export interface LogExplorerDeps {
  systemd: SystemdService;
  k8sWorkloads: K8sWorkloadService;
  docker: DockerService;
  dockerClient: DockerEngineClient;
  aplicacoesRoot: string;
  repoRoot: string;
  panelServiceName?: string;
}

const MAX_FILE_READ_BYTES = 256 * 1024;
const ISO_PREFIX_RE = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+(.*)$/;
// Rejeita quantificadores aninhados, grupos aninhados repetidos ou alternâncias repetidas (ReDoS)
const NESTED_QUANTIFIER_RE = /\([^)]*[+*?][^)]*\)(?:[+*?]|\{\d+,)/;
const OVERLAPPING_ALT_QUANT_RE = /\([^)]*\|[^)]*\)(?:[+*]|\{\d+,)/;
const NESTED_GROUP_QUANT_RE = /\([^()]*\([^()]*\)[^()]*\)(?:[+*?]|\{\d+,)/;

export function compileSafeLogRegex(pattern: string): RegExp {
  const trimmed = pattern.trim();
  if (trimmed.length > 120) {
    throw new ValidationError('Expressão regular excede o limite de 120 caracteres.');
  }
  if (
    NESTED_QUANTIFIER_RE.test(trimmed) ||
    OVERLAPPING_ALT_QUANT_RE.test(trimmed) ||
    NESTED_GROUP_QUANT_RE.test(trimmed)
  ) {
    throw new ValidationError('Expressão regular bloqueada por risco de backtracking excessivo (ReDoS).');
  }
  try {
    return new RegExp(trimmed, 'i');
  } catch (err) {
    throw new ValidationError(
      `Expressão regular inválida: ${err instanceof Error ? err.message : 'erro de sintaxe'}`,
    );
  }
}

export function detectLogLevel(message: string, syslogPriority?: number | null): UnifiedLogLevel {
  if (typeof syslogPriority === 'number' && Number.isFinite(syslogPriority)) {
    if (syslogPriority <= 3) return 'error';
    if (syslogPriority === 4) return 'warn';
    if (syslogPriority <= 6) return 'info';
    return 'debug';
  }

  const trimmed = message.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const lvl = obj.level ?? obj.severity ?? obj.lvl;
      if (typeof lvl === 'number') {
        if (lvl >= 50) return 'error';
        if (lvl >= 40) return 'warn';
        if (lvl >= 30) return 'info';
        return 'debug';
      }
      if (typeof lvl === 'string') {
        const low = lvl.toLowerCase();
        if (low.includes('err') || low.includes('fatal') || low.includes('crit') || low.includes('panic')) {
          return 'error';
        }
        if (low.includes('warn')) return 'warn';
        if (low.includes('info') || low.includes('notice')) return 'info';
        if (low.includes('debug') || low.includes('trace')) return 'debug';
      }
    } catch {
      // ignora JSON malformado
    }
  }

  if (/\b(fatal|panic|crit(?:ical)?|error|err|exception|traceback|oomkilled|crashloopbackoff|failed)\b/i.test(trimmed)) {
    return 'error';
  }
  if (/\b(warn(?:ing)?|deprecated|retry(?:ing)?|timeout)\b/i.test(trimmed)) {
    return 'warn';
  }
  if (/\b(debug|trace|verbose)\b/i.test(trimmed)) {
    return 'debug';
  }
  if (/\b(info|started|listening|ready|connected|ok|completed)\b/i.test(trimmed)) {
    return 'info';
  }
  return 'unknown';
}

function parseTimestampedLine(rawLine: string, fallbackIso: string): { ts: string; message: string } {
  const m = ISO_PREFIX_RE.exec(rawLine);
  if (m) {
    const parsedMs = Date.parse(m[1]!);
    if (Number.isFinite(parsedMs)) {
      return { ts: new Date(parsedMs).toISOString(), message: m[2] ?? '' };
    }
  }
  return { ts: fallbackIso, message: rawLine };
}

function readTailLines(filePath: string, maxLines: number): { lines: string[]; mtimeIso: string } {
  const stat = fs.statSync(filePath);
  const size = stat.size;
  const start = Math.max(0, size - MAX_FILE_READ_BYTES);
  const length = size - start;
  if (length <= 0) {
    return { lines: [], mtimeIso: stat.mtime.toISOString() };
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, start);
    const text = buf.toString('utf8');
    const rawLines = text.split(/\r?\n/);
    // Se começamos no meio do arquivo (> 256 KiB), descarta a primeira linha parcial truncada
    if (start > 0 && rawLines.length > 1) {
      rawLines.shift();
    }
    const lines = rawLines.filter((l) => l.length > 0);
    return {
      lines: lines.slice(-maxLines),
      mtimeIso: stat.mtime.toISOString(),
    };
  } finally {
    fs.closeSync(fd);
  }
}

export class LogExplorerService {
  private readonly rootReal: string;
  private readonly repoReal: string;
  private readonly panelUnit: string;

  constructor(private readonly deps: LogExplorerDeps) {
    this.rootReal = fs.existsSync(deps.aplicacoesRoot)
      ? fs.realpathSync(deps.aplicacoesRoot)
      : path.resolve(deps.aplicacoesRoot);
    this.repoReal = fs.existsSync(deps.repoRoot)
      ? fs.realpathSync(deps.repoRoot)
      : path.resolve(deps.repoRoot);
    const svc = (deps.panelServiceName ?? 'vmcontrol.service').trim();
    this.panelUnit = svc.endsWith('.service') ? svc : `${svc}.service`;
  }

  private isInsidePanelRepo(absPath: string): boolean {
    const rel = path.relative(this.repoReal, absPath);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  }

  private discoverLogFiles(): UnifiedLogSourceItem[] {
    if (!fs.existsSync(this.rootReal)) return [];
    const results: UnifiedLogSourceItem[] = [];
    const skipDirs = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.vmcontrol']);

    const walk = (dir: string, depth: number) => {
      if (depth > 3 || results.length >= 25) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (results.length >= 25) break;
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (this.isInsidePanelRepo(full)) continue;
        if (entry.isDirectory()) {
          if (skipDirs.has(entry.name)) continue;
          walk(full, depth + 1);
        } else if (entry.isFile() && /\.(log|out|err)$/i.test(entry.name)) {
          const rel = path.relative(this.rootReal, full).replace(/\\/g, '/');
          results.push({
            id: `file:${rel}`,
            type: 'file',
            label: entry.name,
            detail: rel,
            group: 'Arquivos de Log',
          });
        }
      }
    };

    walk(this.rootReal, 0);
    return results;
  }

  async listSources(): Promise<UnifiedLogSourcesResponse> {
    const sources: UnifiedLogSourceItem[] = [];

    // 1. Systemd units (prioriza painel, k3s, cloudflared, ssh, fail2ban e units com falha)
    const [unitsRes, podsRes, dockerRes] = await Promise.allSettled([
      this.deps.systemd.listUnits(),
      this.deps.k8sWorkloads.listPods(),
      this.deps.docker.listContainers(false),
    ]);

    if (unitsRes.status === 'fulfilled') {
      const prioritySet = new Set([
        this.panelUnit,
        'k3s.service',
        'cloudflared.service',
        'docker.service',
        'containerd.service',
        'ssh.service',
        'sshd.service',
        'fail2ban.service',
        'ufw.service',
        'nginx.service',
        'caddy.service',
      ]);
      const sorted = unitsRes.value
        .filter((u) => u.unitType === 'service')
        .sort((a, b) => {
          const aScore =
            (a.activeState === 'failed' ? 0 : 10) + (prioritySet.has(a.name) ? 0 : 5);
          const bScore =
            (b.activeState === 'failed' ? 0 : 10) + (prioritySet.has(b.name) ? 0 : 5);
          if (aScore !== bScore) return aScore - bScore;
          return a.name.localeCompare(b.name);
        })
        .slice(0, 30);

      for (const u of sorted) {
        sources.push({
          id: `systemd:${u.name}`,
          type: 'systemd',
          label: u.name,
          detail: `${u.activeState}/${u.subState}${u.description ? ` · ${u.description.slice(0, 48)}` : ''}`,
          group: 'Systemd',
        });
      }
    }

    if (podsRes.status === 'fulfilled') {
      for (const pod of podsRes.value.slice(0, 40)) {
        const container = pod.containers[0]?.name ?? '';
        sources.push({
          id: `k8s:${pod.namespace}/${pod.name}/${container}`,
          type: 'k8s',
          label: `${pod.namespace}/${pod.name}`,
          detail: `${pod.phase}${container ? ` · ${container}` : ''}`,
          group: `K8s · ${pod.namespace}`,
        });
      }
    }

    if (dockerRes.status === 'fulfilled') {
      for (const c of dockerRes.value.slice(0, 30)) {
        sources.push({
          id: `docker:${c.shortId}:${c.name}`,
          type: 'docker',
          label: c.name,
          detail: `${c.state} · ${c.image}`,
          group: 'Docker',
        });
      }
    }

    sources.push(...this.discoverLogFiles());

    return {
      sources,
      generatedAt: new Date().toISOString(),
    };
  }

  private async fetchSingleSource(
    sourceId: string,
    perSourceLimit: number,
    sinceMs: number,
  ): Promise<{ label: string; entries: UnifiedLogEntry[] }> {
    const colonIdx = sourceId.indexOf(':');
    if (colonIdx === -1) {
      throw new ValidationError(`Identificador de fonte inválido: ${sourceId}`);
    }
    const type = sourceId.slice(0, colonIdx);
    const rest = sourceId.slice(colonIdx + 1);

    if (type === 'systemd') {
      const unit = assertSafeSystemdUnit(rest);
      const res = await this.deps.systemd.readJournal({
        unit,
        priority: 'all',
        lines: perSourceLimit,
      });
      const entries: UnifiedLogEntry[] = [];
      for (let i = 0; i < res.entries.length; i++) {
        const e = res.entries[i]!;
        const tsMs = Date.parse(e.ts);
        if (Number.isFinite(tsMs) && tsMs < sinceMs) continue;
        entries.push({
          id: `${sourceId}:${i}:${e.ts}`,
          ts: e.ts,
          sourceId,
          sourceType: 'systemd',
          sourceLabel: unit,
          level: detectLogLevel(e.message, e.priority),
          message: e.message,
        });
      }
      return { label: unit, entries };
    }

    if (type === 'k8s') {
      const [ns = '', pod = '', container = ''] = rest.split('/');
      assertValidK8sName(ns, 'namespace');
      assertValidK8sName(pod, 'pod');
      const safeContainer = container ? assertValidK8sName(container, 'container') : undefined;
      const raw = await this.deps.k8sWorkloads.getPodLogs(
        ns,
        pod,
        safeContainer,
        perSourceLimit,
        true,
        false,
      );
      const label = `${ns}/${pod}`;
      const fallbackIso = new Date().toISOString();
      const entries: UnifiedLogEntry[] = [];
      const lines = raw.split(/\r?\n/).filter(Boolean);
      for (let i = 0; i < lines.length; i++) {
        const parsed = parseTimestampedLine(lines[i]!, fallbackIso);
        const tsMs = Date.parse(parsed.ts);
        if (Number.isFinite(tsMs) && tsMs < sinceMs) continue;
        entries.push({
          id: `${sourceId}:${i}:${parsed.ts}`,
          ts: parsed.ts,
          sourceId,
          sourceType: 'k8s',
          sourceLabel: label,
          level: detectLogLevel(parsed.message),
          message: parsed.message,
        });
      }
      return { label, entries };
    }

    if (type === 'docker') {
      const [idPart = '', namePart = ''] = rest.split(':');
      const cid = assertValidDockerId(idPart, 'container');
      const label = namePart || cid;
      const rawBuf = await this.deps.dockerClient.getContainerLogsSnapshot(
        cid,
        perSourceLimit,
        Math.floor(sinceMs / 1000),
      );
      const demuxer = new DockerLogDemuxer();
      const text = demuxer.push(rawBuf) + demuxer.flush();
      const fallbackIso = new Date().toISOString();
      const entries: UnifiedLogEntry[] = [];
      const lines = text.split(/\r?\n/).filter(Boolean);
      for (let i = 0; i < lines.length; i++) {
        const parsed = parseTimestampedLine(lines[i]!, fallbackIso);
        entries.push({
          id: `${sourceId}:${i}:${parsed.ts}`,
          ts: parsed.ts,
          sourceId,
          sourceType: 'docker',
          sourceLabel: label,
          level: detectLogLevel(parsed.message),
          message: parsed.message,
        });
      }
      return { label, entries };
    }

    if (type === 'file') {
      const candidate = path.resolve(this.rootReal, rest);
      const rel = path.relative(this.rootReal, candidate);
      if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(candidate)) {
        throw new ForbiddenError('Arquivo de log fora do escopo permitido ou inexistente.');
      }
      const real = fs.realpathSync(candidate);
      const realRel = path.relative(this.rootReal, real);
      if (realRel.startsWith('..') || path.isAbsolute(realRel) || this.isInsidePanelRepo(real)) {
        throw new ForbiddenError('Acesso negado a este arquivo de log.');
      }
      if (!/\.(log|out|err)$/i.test(real)) {
        throw new ForbiddenError('Apenas arquivos .log, .out ou .err podem ser lidos na Central de Logs.');
      }
      const { lines, mtimeIso } = readTailLines(real, perSourceLimit);
      const label = path.basename(real);
      const entries: UnifiedLogEntry[] = [];
      for (let i = 0; i < lines.length; i++) {
        const parsed = parseTimestampedLine(lines[i]!, mtimeIso);
        const tsMs = Date.parse(parsed.ts);
        if (Number.isFinite(tsMs) && tsMs < sinceMs) continue;
        entries.push({
          id: `${sourceId}:${i}`,
          ts: parsed.ts,
          sourceId,
          sourceType: 'file',
          sourceLabel: label,
          level: detectLogLevel(parsed.message),
          message: parsed.message,
        });
      }
      return { label, entries };
    }

    throw new ValidationError(`Tipo de fonte de log não suportado: ${type}`);
  }

  async queryLogs(body: UnifiedLogQueryBody): Promise<UnifiedLogQueryResponse> {
    const uniqueIds = Array.from(new Set(body.sourceIds)).slice(0, 8);
    const sinceMs = Date.now() - body.sinceMinutes * 60_000;
    const perSourceLimit = Math.min(250, Math.max(40, Math.ceil((body.limit * 1.5) / uniqueIds.length)));

    const regex =
      body.search?.trim() && body.useRegex ? compileSafeLogRegex(body.search) : null;
    const plainSearch =
      body.search?.trim() && !body.useRegex ? body.search.trim().toLowerCase() : null;
    const levelFilter =
      body.levels && body.levels.length > 0 ? new Set<UnifiedLogLevel>(body.levels) : null;

    const settled = await Promise.allSettled(
      uniqueIds.map((id) => this.fetchSingleSource(id, perSourceLimit, sinceMs)),
    );

    const allMatched: UnifiedLogEntry[] = [];
    const sourceStats: UnifiedLogSourceStat[] = [];

    for (let i = 0; i < uniqueIds.length; i++) {
      const id = uniqueIds[i]!;
      const outcome = settled[i]!;
      if (outcome.status === 'rejected') {
        sourceStats.push({
          sourceId: id,
          sourceLabel: id.slice(id.indexOf(':') + 1),
          count: 0,
          error:
            outcome.reason instanceof Error
              ? outcome.reason.message.slice(0, 200)
              : 'Falha ao consultar fonte.',
        });
        continue;
      }

      const { label, entries } = outcome.value;
      let matchedForSource = 0;
      for (const entry of entries) {
        if (levelFilter && !levelFilter.has(entry.level)) continue;
        if (regex && !regex.test(entry.message) && !regex.test(entry.sourceLabel)) continue;
        if (
          plainSearch &&
          !entry.message.toLowerCase().includes(plainSearch) &&
          !entry.sourceLabel.toLowerCase().includes(plainSearch)
        ) {
          continue;
        }
        allMatched.push(entry);
        matchedForSource += 1;
      }
      sourceStats.push({
        sourceId: id,
        sourceLabel: label,
        count: matchedForSource,
        error: null,
      });
    }

    // Ordena do mais recente para o mais antigo para diagnóstico rápido
    allMatched.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));

    const countsByLevel = { error: 0, warn: 0, info: 0, debug: 0, unknown: 0 };
    for (const e of allMatched) {
      countsByLevel[e.level] += 1;
    }

    const truncated = allMatched.length > body.limit;
    return {
      entries: allMatched.slice(0, body.limit),
      countsByLevel,
      sourceStats,
      truncated,
      queriedAt: new Date().toISOString(),
    };
  }
}
