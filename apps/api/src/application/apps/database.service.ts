import { spawn } from 'node:child_process';
import { PassThrough, Writable } from 'node:stream';
import type {
  DatabaseCatalogItem,
  DatabaseEngine,
  DatabaseInspect,
  DatabaseInstance,
  DatabaseModel,
  DatabaseQueryBody,
  DatabaseQueryResult,
  DatabaseSchemaEntity,
  DatabaseSchemaResponse,
} from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import { buildSafeSubprocessEnv } from '../../infrastructure/os/command-runner.js';
import type { BackupService } from '../backups/backup.service.js';
import type { DockerService } from '../docker/docker.service.js';
import {
  MAX_MODEL_TABLES,
  MONGO_MODEL_SCRIPT,
  parseModel,
  POSTGRES_MODEL_SQL,
} from './database-model.js';

const SAFE_DB_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const SAFE_COLLECTION_RE = /^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$/;
const MAX_STDERR_BYTES = 256 * 1024;
const MAX_QUERY_OUTPUT_BYTES = 512 * 1024;

const FORBIDDEN_SQL_WORDS_RE =
  /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|copy|call|do|vacuum|reindex|cluster|refresh|merge|lock|set\s+role|set\s+session|reset\s+role)\b/i;

const ALLOWED_SQL_START_RE = /^(select|with|show|explain|values)\b/i;

export function assertReadOnlySql(rawSql: string): string {
  const trimmed = rawSql.trim().replace(/;+\s*$/, '');
  if (!trimmed) {
    throw new ValidationError('Informe uma consulta SQL somente leitura (SELECT/WITH/SHOW/EXPLAIN).');
  }
  // Bloqueia meta-comandos do psql (\!, \copy, \c, \gexec, \i, \o, etc.) em qualquer linha
  if (/(?:^|[\r\n])\s*\\/.test(rawSql)) {
    throw new ValidationError('Meta-comandos psql iniciados por contrabarra (\\) não são permitidos.');
  }
  // Remove comentários de linha e bloco antes de validar a instrução
  const stripped = trimmed
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();

  if (!ALLOWED_SQL_START_RE.test(stripped)) {
    throw new ValidationError(
      'Apenas consultas somente leitura são permitidas (SELECT, WITH, SHOW, EXPLAIN ou VALUES).',
    );
  }
  // Impede múltiplas instruções encadeadas por ponto e vírgula e contrabarras fora de strings simples
  const withoutStrings = stripped.replace(/'(?:''|[^'])*'/g, "''");
  if (withoutStrings.includes(';') || withoutStrings.includes('\\')) {
    throw new ValidationError(
      'Envie apenas uma instrução SQL pura por consulta (sem ponto e vírgula interno nem meta-comandos \\).',
    );
  }
  if (FORBIDDEN_SQL_WORDS_RE.test(withoutStrings)) {
    throw new ValidationError(
      'Palavras-chave de escrita/DDL não são permitidas no modo Read-Only Explorer.',
    );
  }
  return trimmed;
}

const FORBIDDEN_MONGO_KEYS = new Set(['$where', '$function', '$accumulator']);

export function assertSafeMongoJsonObject(
  rawJson: string | undefined,
  fieldLabel: string,
): Record<string, unknown> {
  if (!rawJson || !rawJson.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new ValidationError(`${fieldLabel} deve ser um objeto JSON válido (ex.: {"status": "ativo"}).`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError(`${fieldLabel} deve ser um objeto JSON.`);
  }
  const walk = (node: unknown, depth: number) => {
    if (depth > 8) throw new ValidationError(`${fieldLabel} excede profundidade máxima permitida.`);
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (FORBIDDEN_MONGO_KEYS.has(k)) {
        throw new ValidationError(`Operador MongoDB bloqueado por segurança: ${k}`);
      }
      walk(v, depth + 1);
    }
  };
  walk(parsed, 0);
  return parsed as Record<string, unknown>;
}

export function parseCsvTable(csv: string, maxRows: number): {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  truncated: boolean;
} {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csv[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field);
      if (row.length > 1 || row[0] !== '') {
        records.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    records.push(row);
  }

  if (records.length === 0) {
    return { columns: [], rows: [], truncated: false };
  }

  const columns = records[0]!;
  const dataRecords = records.slice(1);
  const truncated = dataRecords.length > maxRows;
  const rows = dataRecords.slice(0, maxRows).map((vals) => {
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < columns.length; c++) {
      const colName = columns[c] || `col_${c + 1}`;
      obj[colName] = vals[c] ?? null;
    }
    return obj;
  });

  return { columns, rows, truncated };
}

function detectEngine(image: string, name: string): DatabaseEngine | null {
  const hay = `${image} ${name}`.toLowerCase();
  if (/(^|[/:_-])(mongo|mongodb)([:_-]|$)/.test(hay)) return 'mongodb';
  if (/(^|[/:_-])(postgres|postgresql|postgis|timescaledb)([:_-]|$)/.test(hay)) return 'postgres';
  if (/(^|[/:_-])(redis|valkey|dragonfly)([:_-]|$)/.test(hay)) return 'redis';
  return null;
}

function assertSafeDbName(name?: string): string | undefined {
  if (!name?.trim()) return undefined;
  const trimmed = name.trim();
  if (!SAFE_DB_NAME_RE.test(trimmed)) {
    throw new ValidationError('Nome do banco de dados inválido.');
  }
  return trimmed;
}

export class DatabaseService {
  constructor(
    private readonly k8sProvider: K8sClientProvider,
    private readonly dockerService: DockerService,
    private readonly backupService: BackupService,
  ) {}

  async listInstances(): Promise<DatabaseInstance[]> {
    const instances: DatabaseInstance[] = [];

    // 1. Descobrir em Pods Kubernetes (K3s)
    if (this.k8sProvider.isAvailable()) {
      try {
        const { core } = this.k8sProvider.requireClients();
        const pods = await core.listPodForAllNamespaces();
        for (const pod of pods.items ?? []) {
          const ns = pod.metadata?.namespace ?? 'default';
          const podName = pod.metadata?.name ?? '';
          if (!podName || ns === 'kube-system') continue;
          const containers = pod.spec?.containers ?? [];
          for (const c of containers) {
            const engine = detectEngine(c.image ?? '', `${podName}-${c.name}`);
            if (!engine) continue;
            const statusObj = (pod.status?.containerStatuses ?? []).find((cs) => cs.name === c.name);
            instances.push({
              id: `k8s:${ns}:${podName}:${c.name}`,
              source: 'k8s',
              engine,
              name: `${ns}/${podName}`,
              namespace: ns,
              podOrContainer: podName,
              containerName: c.name,
              image: c.image ?? 'unknown',
              status: pod.status?.phase ?? 'Unknown',
              ready: Boolean(statusObj?.ready),
            });
            break;
          }
        }
      } catch {
        // K3s indisponível — segue para Docker
      }
    }

    // 2. Descobrir em Containers Docker
    try {
      const containers = await this.dockerService.listContainers(false);
      for (const c of containers) {
        const engine = detectEngine(c.image, c.name);
        if (!engine) continue;
        instances.push({
          id: `docker:${c.shortId}`,
          source: 'docker',
          engine,
          name: c.name,
          namespace: c.composeProject,
          podOrContainer: c.id,
          containerName: null,
          image: c.image,
          status: c.state,
          ready: c.state === 'running',
        });
      }
    } catch {
      // Docker indisponível
    }

    return instances.sort((a, b) => a.name.localeCompare(b.name));
  }

  private async findInstance(id: string): Promise<DatabaseInstance> {
    const all = await this.listInstances();
    const found = all.find((i) => i.id === id);
    if (!found) {
      throw new NotFoundError(`Instância de banco de dados não encontrada: ${id}`);
    }
    if (!found.ready) {
      throw new ValidationError(`A instância "${found.name}" não está em execução/pronta.`);
    }
    return found;
  }

  private async execInInstance(
    inst: DatabaseInstance,
    cmd: string[],
    opts?: { stdin?: Buffer; timeoutMs?: number; maxOutputBytes?: number },
  ): Promise<{ stdout: Buffer; stderr: string }> {
    const timeoutMs = opts?.timeoutMs ?? 60_000;
    const maxBytes = opts?.maxOutputBytes ?? 128 * 1024 * 1024;

    if (inst.source === 'k8s') {
      const { exec } = this.k8sProvider.requireClients();
      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      let totalOut = 0;
      let totalErr = 0;
      let overflowed = false;

      let onOverflow: (() => void) | null = null;
      const stdout = new Writable({
        write(chunk: Buffer, _enc, cb) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalOut += buf.byteLength;
          if (totalOut <= maxBytes) {
            outChunks.push(buf);
          } else if (!overflowed) {
            overflowed = true;
            onOverflow?.();
          }
          cb();
        },
      });
      const stderr = new Writable({
        write(chunk: Buffer, _enc, cb) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (totalErr < MAX_STDERR_BYTES) {
            errChunks.push(buf.subarray(0, MAX_STDERR_BYTES - totalErr));
            totalErr += buf.byteLength;
          }
          cb();
        },
      });
      const stdinStream = opts?.stdin ? new PassThrough() : null;

      return new Promise<{ stdout: Buffer; stderr: string }>((resolve, reject) => {
        let settled = false;
        let wsConn: { close: () => void; on?: (ev: string, fn: (...args: unknown[]) => void) => void } | null = null;
        const finishError = (err: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            wsConn?.close();
          } catch {
            // noop
          }
          reject(err);
        };
        onOverflow = () => {
          finishError(
            new ValidationError(
              `Dump excedeu o limite máximo suportado em memória (${Math.round(maxBytes / (1024 * 1024))} MiB).`,
            ),
          );
        };
        const timer = setTimeout(() => {
          finishError(new Error('Timeout ao executar comando no pod de banco de dados.'));
        }, timeoutMs);

        void exec
          .exec(
            inst.namespace ?? 'default',
            inst.podOrContainer,
            inst.containerName ?? '',
            cmd,
            stdout,
            stderr,
            stdinStream,
            false,
            (status) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              const errText = Buffer.concat(errChunks).toString('utf8').trim();
              if (status.status && status.status !== 'Success') {
                reject(new Error(errText || status.message || `Comando falhou (${status.status})`));
                return;
              }
              if (overflowed) {
                reject(
                  new ValidationError(
                    `Dump excedeu o limite máximo suportado em memória (${Math.round(maxBytes / (1024 * 1024))} MiB).`,
                  ),
                );
                return;
              }
              resolve({ stdout: Buffer.concat(outChunks), stderr: errText });
            },
          )
          .then((conn) => {
            wsConn = conn as unknown as typeof wsConn;
            if (settled) {
              try {
                wsConn?.close();
              } catch {
                // noop
              }
              return;
            }
            wsConn?.on?.('error', (err: unknown) => {
              finishError(err instanceof Error ? err : new Error('Erro na conexão K8s exec.'));
            });
            wsConn?.on?.('close', () => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                const errText = Buffer.concat(errChunks).toString('utf8').trim();
                if (overflowed) {
                  reject(
                    new ValidationError(
                      `Dump excedeu o limite máximo suportado em memória (${Math.round(maxBytes / (1024 * 1024))} MiB).`,
                    ),
                  );
                } else {
                  resolve({ stdout: Buffer.concat(outChunks), stderr: errText });
                }
              }
            });
            if (stdinStream && opts?.stdin) {
              stdinStream.end(opts.stdin);
            }
          })
          .catch((err) => {
            finishError(err instanceof Error ? err : new Error(String(err)));
          });
      });
    }

    // Docker exec nativo via spawn sem shell
    return new Promise<{ stdout: Buffer; stderr: string }>((resolve, reject) => {
      let settled = false;
      const args = ['exec', ...(opts?.stdin ? ['-i'] : []), inst.podOrContainer, ...cmd];
      const child = spawn('docker', args, {
        stdio: [opts?.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        env: buildSafeSubprocessEnv(),
      });
      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      let totalOut = 0;
      let totalErr = 0;
      let overflowed = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGTERM');
        reject(new Error('Timeout ao executar comando no container de banco de dados.'));
      }, timeoutMs);

      child.stdout?.on('data', (c: Buffer) => {
        totalOut += c.byteLength;
        if (totalOut <= maxBytes) {
          outChunks.push(c);
        } else if (!overflowed) {
          overflowed = true;
          child.kill('SIGTERM');
        }
      });
      child.stderr?.on('data', (c: Buffer) => {
        if (totalErr < MAX_STDERR_BYTES) {
          errChunks.push(c.subarray(0, MAX_STDERR_BYTES - totalErr));
          totalErr += c.byteLength;
        }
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
        if (overflowed) {
          reject(
            new ValidationError(
              `Dump excedeu o limite máximo suportado em memória (${Math.round(maxBytes / (1024 * 1024))} MiB).`,
            ),
          );
          return;
        }
        const errText = Buffer.concat(errChunks).toString('utf8').trim();
        if (code !== 0) {
          reject(new Error(errText || `docker exec falhou (exit ${code})`));
          return;
        }
        resolve({ stdout: Buffer.concat(outChunks), stderr: errText });
      });
      if (opts?.stdin && child.stdin) {
        child.stdin.on('error', () => undefined);
        child.stdin.end(opts.stdin);
      }
    });
  }

  async inspectInstance(id: string): Promise<DatabaseInspect> {
    const inst = await this.findInstance(id);

    if (inst.engine === 'mongodb') {
      const jsEval = `
        const dbs = db.adminCommand({ listDatabases: 1 });
        let st = {};
        try { st = db.adminCommand({ serverStatus: 1 }); } catch (e) {}
        const bi = db.adminCommand({ buildInfo: 1 });
        const list = (dbs.databases || []).map((d) => {
          let cols = null;
          try { cols = db.getSiblingDB(d.name).getCollectionNames().length; } catch (e) {}
          return { name: d.name, sizeBytes: Number(d.sizeOnDisk || 0), collectionsOrTables: cols };
        });
        print(JSON.stringify({
          version: bi.version || null,
          totalSizeBytes: Number(dbs.totalSize || 0),
          connections: st.connections ? Number(st.connections.current || 0) : null,
          uptimeSeconds: st.uptime ? Number(st.uptime) : null,
          databases: list
        }));
      `.replace(/\n/g, ' ');

      const shellScript = `
        set --
        if [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
          set -- -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin
        fi
        if command -v mongosh >/dev/null 2>&1; then
          MONGO_BIN=$(command -v mongosh || command -v mongo)
        "$MONGO_BIN" --quiet "$@" --eval '${jsEval.replace(/'/g, "'\\''")}'
        else
          mongo --quiet "$@" --eval '${jsEval.replace(/'/g, "'\\''")}'
        fi
      `;

      const { stdout } = await this.execInInstance(inst, ['sh', '-c', shellScript], { timeoutMs: 25_000 });
      const text = stdout.toString('utf8').trim();
      const lastLine = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{')) ?? '{}';
      const parsed = JSON.parse(lastLine) as {
        version?: string | null;
        totalSizeBytes?: number | null;
        connections?: number | null;
        uptimeSeconds?: number | null;
        databases?: DatabaseCatalogItem[];
      };

      return {
        instance: inst,
        version: parsed.version ?? null,
        totalSizeBytes: parsed.totalSizeBytes ?? null,
        connections: parsed.connections ?? null,
        uptimeSeconds: parsed.uptimeSeconds ?? null,
        databases: parsed.databases ?? [],
        rawSummary: `MongoDB ${parsed.version ?? ''} · ${(parsed.databases ?? []).length} banco(s)`,
      };
    }

    if (inst.engine === 'postgres') {
      const shellScript = `
        export PGPASSWORD="\${POSTGRES_PASSWORD:-}"
        U="\${POSTGRES_USER:-postgres}"
        D="\${POSTGRES_DB:-postgres}"
        echo "VER=$(psql -U "$U" -d "$D" -At -c "SHOW server_version;")"
        echo "CONN=$(psql -U "$U" -d "$D" -At -c "SELECT count(*) FROM pg_stat_activity;")"
        psql -U "$U" -d "$D" -At -F '|' -c "SELECT datname, pg_database_size(datname) FROM pg_database WHERE datistemplate = false ORDER BY pg_database_size(datname) DESC;"
      `;
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', shellScript], { timeoutMs: 25_000 });
      const lines = stdout.toString('utf8').trim().split(/\r?\n/);
      let version: string | null = null;
      let connections: number | null = null;
      const databases: DatabaseCatalogItem[] = [];
      let totalSizeBytes = 0;

      for (const line of lines) {
        if (line.startsWith('VER=')) version = line.slice(4).trim();
        else if (line.startsWith('CONN=')) connections = Number.parseInt(line.slice(5).trim(), 10) || 0;
        else if (line.includes('|')) {
          const [name, sizeStr] = line.split('|');
          const sizeBytes = Number.parseInt(sizeStr ?? '0', 10) || 0;
          totalSizeBytes += sizeBytes;
          if (name) databases.push({ name, sizeBytes, collectionsOrTables: null });
        }
      }

      return {
        instance: inst,
        version,
        totalSizeBytes,
        connections,
        uptimeSeconds: null,
        databases,
        rawSummary: `PostgreSQL ${version ?? ''} · ${databases.length} banco(s)`,
      };
    }

    // Redis
    const redisScript = `
      set --
      if [ -n "$REDIS_PASSWORD" ]; then set -- -a "$REDIS_PASSWORD" --no-auth-warning; fi
      redis-cli "$@" INFO server memory clients keyspace
    `;
    const { stdout } = await this.execInInstance(inst, ['sh', '-c', redisScript], { timeoutMs: 20_000 });
    const raw = stdout.toString('utf8');
    const kv = new Map<string, string>();
    const databases: DatabaseCatalogItem[] = [];

    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith('#') || !line.includes(':')) continue;
      const idx = line.indexOf(':');
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      kv.set(k, v);
      if (/^db\d+$/.test(k)) {
        const keysMatch = /keys=(\d+)/.exec(v);
        databases.push({
          name: k,
          sizeBytes: null,
          collectionsOrTables: keysMatch?.[1] ? Number.parseInt(keysMatch[1], 10) : 0,
        });
      }
    }

    return {
      instance: inst,
      version: kv.get('redis_version') ?? null,
      totalSizeBytes: kv.get('used_memory') ? Number.parseInt(kv.get('used_memory')!, 10) : null,
      connections: kv.get('connected_clients')
        ? Number.parseInt(kv.get('connected_clients')!, 10)
        : null,
      uptimeSeconds: kv.get('uptime_in_seconds')
        ? Number.parseInt(kv.get('uptime_in_seconds')!, 10)
        : null,
      databases,
      rawSummary: `Redis ${kv.get('redis_version') ?? ''} · ${kv.get('used_memory_human') ?? ''}`,
    };
  }

  async createDump(
    id: string,
    rawDatabaseName?: string,
  ): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
    const inst = await this.findInstance(id);
    const dbName = assertSafeDbName(rawDatabaseName);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const slug = inst.name.replace(/[^a-zA-Z0-9_-]/g, '-');

    if (inst.engine === 'mongodb') {
      const dbFlag = dbName ? `--db="${dbName}"` : '';
      const script = `
        set --
        if [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
          set -- -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin
        fi
        mongodump "$@" ${dbFlag} --archive --gzip
      `;
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], { timeoutMs: 180_000 });
      return {
        buffer: stdout,
        fileName: `${slug}${dbName ? `-${dbName}` : ''}-${stamp}.archive.gz`,
        contentType: 'application/gzip',
      };
    }

    if (inst.engine === 'postgres') {
      // Propaga código de saída exato do pg_dumpall em POSIX sh (dash/ash/bash) via FD 3/4 sem gravar arquivo temporário
      const script = dbName
        ? `export PGPASSWORD="\${POSTGRES_PASSWORD:-}"; U="\${POSTGRES_USER:-postgres}"; pg_dump -U "$U" -Fc "${dbName}"`
        : `export PGPASSWORD="\${POSTGRES_PASSWORD:-}"; U="\${POSTGRES_USER:-postgres}"; exec 3>&1; S=$( ( (pg_dumpall -U "$U"; echo $? >&4) | gzip -c >&3 ) 4>&1 ); exit "\${S:-1}"`;
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], { timeoutMs: 180_000 });
      return {
        buffer: stdout,
        fileName: `${slug}${dbName ? `-${dbName}` : '-all'}-${stamp}.${dbName ? 'dump' : 'sql.gz'}`,
        contentType: 'application/octet-stream',
      };
    }

    // Redis RDB snapshot
    const script = `
      set --
      if [ -n "$REDIS_PASSWORD" ]; then set -- -a "$REDIS_PASSWORD" --no-auth-warning; fi
      redis-cli "$@" --rdb -
    `;
    const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], { timeoutMs: 120_000 });
    return {
      buffer: stdout,
      fileName: `${slug}-${stamp}.rdb`,
      contentType: 'application/octet-stream',
    };
  }

  async backupToS3(
    id: string,
    rawDatabaseName?: string,
    encrypt?: boolean,
  ): Promise<{ objectKey: string; sizeBytes: number; encrypted: boolean }> {
    const inst = await this.findInstance(id);
    const dump = await this.createDump(id, rawDatabaseName);
    const shouldEncrypt = encrypt ?? (await this.backupService.hasEncryptionPassphrase());
    return this.backupService.uploadBufferToS3({
      subPrefix: `databases/${inst.engine}`,
      fileName: dump.fileName,
      buffer: dump.buffer,
      encrypt: shouldEncrypt,
      policyName: `DB Dump (${inst.engine}: ${inst.name})`,
      sourceType: `db-${inst.engine}`,
    });
  }

  async restoreDump(id: string, dumpBuffer: Buffer, rawDatabaseName?: string): Promise<{ ok: boolean; message: string }> {
    const inst = await this.findInstance(id);
    const dbName = assertSafeDbName(rawDatabaseName);
    if (dumpBuffer.byteLength === 0) {
      throw new ValidationError('Arquivo de dump está vazio.');
    }

    if (inst.engine === 'mongodb') {
      const nsInclude = dbName ? `--nsInclude="${dbName}.*"` : '';
      const script = `
        set --
        if [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
          set -- -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin
        fi
        mongorestore "$@" --archive --gzip --drop ${nsInclude}
      `;
      const { stderr } = await this.execInInstance(inst, ['sh', '-c', script], {
        stdin: dumpBuffer,
        timeoutMs: 240_000,
      });
      return { ok: true, message: stderr.slice(-300) || 'mongorestore concluído com sucesso.' };
    }

    if (inst.engine === 'postgres') {
      const targetDb = dbName ?? 'postgres';
      const script = `export PGPASSWORD="\${POSTGRES_PASSWORD:-}"; U="\${POSTGRES_USER:-postgres}"; pg_restore -U "$U" -d "${targetDb}" --clean --if-exists`;
      await this.execInInstance(inst, ['sh', '-c', script], {
        stdin: dumpBuffer,
        timeoutMs: 240_000,
      });
      return { ok: true, message: `pg_restore concluído no banco "${targetDb}".` };
    }

    throw new ValidationError(
      'Restauração direta via upload ainda é suportada para MongoDB (.archive.gz) e PostgreSQL (.dump).',
    );
  }

  /** Tabelas, colunas e chaves de um banco. Não lê nem devolve dados. */
  async describeModel(id: string, rawDatabaseName: string): Promise<DatabaseModel> {
    const inst = await this.findInstance(id);
    const database = assertSafeDbName(rawDatabaseName) ?? 'postgres';
    const limits = { timeoutMs: 30_000, maxOutputBytes: 8 * 1024 * 1024 };

    if (inst.engine === 'postgres') {
      const { stdout } = await this.execInInstance(
        inst,
        [
          'sh',
          '-c',
          `export PGPASSWORD="\${POSTGRES_PASSWORD:-}"; psql -X -q -At -v ON_ERROR_STOP=1 -U "\${POSTGRES_USER:-postgres}" -d "${database}"`,
        ],
        { ...limits, stdin: Buffer.from(POSTGRES_MODEL_SQL, 'utf8') },
      );
      return { engine: inst.engine, database, ...parseModel(stdout.toString('utf8')) };
    }

    if (inst.engine === 'mongodb') {
      const script = `
        set --
        if [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
          set -- -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin
        fi
        mongosh --quiet "$@" --eval '${MONGO_MODEL_SCRIPT.replace(/\n/g, ' ').replace(/'/g, "'\\''")}'
      `;
      const spec = JSON.stringify({ db: database, maxTables: MAX_MODEL_TABLES });
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], {
        ...limits,
        stdin: Buffer.from(spec, 'utf8'),
      });
      return { engine: inst.engine, database, ...parseModel(stdout.toString('utf8')) };
    }

    throw new ValidationError('O Redis guarda chaves soltas: não tem tabelas para desenhar.');
  }

  async browseSchema(
    id: string,
    opts?: { database?: string; pattern?: string; cursor?: string },
  ): Promise<DatabaseSchemaResponse> {
    const inst = await this.findInstance(id);
    const dbName = assertSafeDbName(opts?.database);

    if (inst.engine === 'postgres') {
      const targetDb = dbName ?? 'postgres';
      const sql = `
SELECT
  n.nspname,
  c.relname,
  COALESCE(s.n_live_tup, 0),
  COALESCE(pg_total_relation_size(c.oid), 0)
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE c.relkind IN ('r', 'p', 'v', 'm')
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY n.nspname, c.relname
LIMIT 200;
`;
      const script = `export PGPASSWORD="\${POSTGRES_PASSWORD:-}"; U="\${POSTGRES_USER:-postgres}"; psql -U "$U" -d "${targetDb}" -X -At -F '|'`;
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], {
        stdin: Buffer.from(sql, 'utf8'),
        timeoutMs: 20_000,
        maxOutputBytes: MAX_QUERY_OUTPUT_BYTES,
      });
      const entities: DatabaseSchemaEntity[] = stdout
        .toString('utf8')
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [schema = 'public', name = '', rowsStr = '0', sizeStr = '0'] = line.split('|');
          return {
            name,
            schema,
            kind: 'table' as const,
            rowOrDocCount: Number.parseInt(rowsStr, 10) || 0,
            sizeBytes: Number.parseInt(sizeStr, 10) || 0,
          };
        })
        .filter((e) => Boolean(e.name));

      return { engine: 'postgres', database: targetDb, entities };
    }

    if (inst.engine === 'mongodb') {
      const targetDb = dbName ?? 'admin';
      const spec = JSON.stringify({ db: targetDb });
      const jsEval = `
        const fs = require('fs');
        const spec = JSON.parse(fs.readFileSync(0, 'utf8'));
        const target = db.getSiblingDB(spec.db);
        const names = target.getCollectionNames().sort().slice(0, 200);
        const out = names.map((name) => {
          let count = null;
          let sizeBytes = null;
          try { count = target.getCollection(name).estimatedDocumentCount(); } catch (e) {}
          try {
            const st = target.runCommand({ collStats: name });
            if (st && typeof st.size === 'number') sizeBytes = st.size;
          } catch (e) {}
          return { name, kind: 'collection', rowOrDocCount: count, sizeBytes };
        });
        print(JSON.stringify(out));
      `.replace(/\n/g, ' ');
      const script = `
        set --
        if [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
          set -- -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin
        fi
        MONGO_BIN=$(command -v mongosh || command -v mongo)
        "$MONGO_BIN" --quiet "$@" --eval '${jsEval.replace(/'/g, "'\\''")}'
      `;
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], {
        stdin: Buffer.from(spec, 'utf8'),
        timeoutMs: 25_000,
        maxOutputBytes: MAX_QUERY_OUTPUT_BYTES,
      });
      const text = stdout.toString('utf8').trim();
      const jsonLine = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('[')) ?? '[]';
      const entities = JSON.parse(jsonLine) as DatabaseSchemaEntity[];
      return { engine: 'mongodb', database: targetDb, entities };
    }

    // Redis: SCAN não-bloqueante + TYPE + TTL por chave
    const rawDb = opts?.database?.trim() ?? 'db0';
    const dbIndexMatch = /^db(\d+)$/i.exec(rawDb);
    const dbIndex = dbIndexMatch ? Number.parseInt(dbIndexMatch[1]!, 10) : 0;
    const cursor = /^\d+$/.test(opts?.cursor ?? '') ? opts!.cursor! : '0';
    const patternRaw = (opts?.pattern?.trim() || '*').slice(0, 120);
    if (/[\r\n\0]/.test(patternRaw)) {
      throw new ValidationError('Padrão Redis inválido.');
    }

    const scanScript = `
      set --
      if [ -n "$REDIS_PASSWORD" ]; then set -- -a "$REDIS_PASSWORD" --no-auth-warning; fi
      PAT=$(cat)
      redis-cli "$@" -n ${dbIndex} --raw SCAN ${cursor} MATCH "$PAT" COUNT 50
    `;
    const { stdout: scanOut } = await this.execInInstance(inst, ['sh', '-c', scanScript], {
      stdin: Buffer.from(patternRaw, 'utf8'),
      timeoutMs: 15_000,
      maxOutputBytes: MAX_QUERY_OUTPUT_BYTES,
    });
    const scanLines = scanOut.toString('utf8').split(/\r?\n/);
    const nextCursor = scanLines[0]?.trim() || '0';
    const keys = scanLines
      .slice(1)
      .filter((k) => k.length > 0)
      .slice(0, 60);

    const entities: DatabaseSchemaEntity[] = [];
    if (keys.length > 0) {
      const pipelineCmds = keys
        .flatMap((k) => {
          const escaped = JSON.stringify(k);
          return [`TYPE ${escaped}`, `TTL ${escaped}`];
        })
        .join('\n');
      const metaScript = `
        set --
        if [ -n "$REDIS_PASSWORD" ]; then set -- -a "$REDIS_PASSWORD" --no-auth-warning; fi
        redis-cli "$@" -n ${dbIndex} --raw
      `;
      const { stdout: metaOut } = await this.execInInstance(inst, ['sh', '-c', metaScript], {
        stdin: Buffer.from(`${pipelineCmds}\n`, 'utf8'),
        timeoutMs: 15_000,
        maxOutputBytes: MAX_QUERY_OUTPUT_BYTES,
      });
      const metaLines = metaOut.toString('utf8').split(/\r?\n/);
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!;
        const keyType = metaLines[i * 2]?.trim() || 'unknown';
        const ttlRaw = Number.parseInt(metaLines[i * 2 + 1]?.trim() ?? '-1', 10);
        entities.push({
          name: key,
          kind: 'key',
          rowOrDocCount: null,
          sizeBytes: null,
          keyType,
          ttlSeconds: Number.isFinite(ttlRaw) ? ttlRaw : -1,
        });
      }
    }

    return {
      engine: 'redis',
      database: `db${dbIndex}`,
      entities,
      nextCursor,
    };
  }

  async runReadOnlyQuery(id: string, body: DatabaseQueryBody): Promise<DatabaseQueryResult> {
    const inst = await this.findInstance(id);
    const startedMs = performance.now();
    const limit = Math.min(200, Math.max(1, body.limit ?? 50));
    const skip = Math.max(0, body.skip ?? 0);

    if (inst.engine === 'postgres') {
      const targetDb = assertSafeDbName(body.database) ?? 'postgres';
      const sql = assertReadOnlySql(body.sql ?? '');
      // Executa sempre em transação READ ONLY + timeout 5s + ROLLBACK garantido
      const wrappedSql = [
        'BEGIN TRANSACTION READ ONLY;',
        "SET LOCAL statement_timeout = '5000ms';",
        `${sql};`,
        'ROLLBACK;',
      ].join('\n');

      const script = `export PGPASSWORD="\${POSTGRES_PASSWORD:-}"; export PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=5000"; U="\${POSTGRES_USER:-postgres}"; psql -U "$U" -d "${targetDb}" --no-psqlrc -X -q -v ON_ERROR_STOP=1 --csv`;
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], {
        stdin: Buffer.from(wrappedSql, 'utf8'),
        timeoutMs: 15_000,
        maxOutputBytes: MAX_QUERY_OUTPUT_BYTES,
      });
      const parsed = parseCsvTable(stdout.toString('utf8'), limit);
      return {
        engine: 'postgres',
        database: targetDb,
        columns: parsed.columns,
        rows: parsed.rows,
        rowCount: parsed.rows.length,
        truncated: parsed.truncated,
        durationMs: Math.max(0, Math.round(performance.now() - startedMs)),
      };
    }

    if (inst.engine === 'mongodb') {
      const targetDb = assertSafeDbName(body.database) ?? 'admin';
      const collection = body.collection?.trim() ?? '';
      if (!collection || !SAFE_COLLECTION_RE.test(collection)) {
        throw new ValidationError('Informe uma coleção MongoDB válida.');
      }
      const filter = assertSafeMongoJsonObject(body.filterJson, 'Filtro JSON');
      const sort = assertSafeMongoJsonObject(body.sortJson, 'Ordenação JSON');

      const spec = JSON.stringify({
        db: targetDb,
        collection,
        filter,
        sort,
        skip,
        limit: limit + 1,
      });

      const jsEval = `
        const fs = require('fs');
        const spec = JSON.parse(fs.readFileSync(0, 'utf8'));
        const cur = db.getSiblingDB(spec.db).getCollection(spec.collection)
          .find(spec.filter)
          .sort(spec.sort)
          .skip(spec.skip)
          .limit(spec.limit)
          .maxTimeMS(5000);
        const docs = cur.toArray();
        print(JSON.stringify(docs));
      `.replace(/\n/g, ' ');

      const script = `
        set --
        if [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
          set -- -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin
        fi
        MONGO_BIN=$(command -v mongosh || command -v mongo)
        "$MONGO_BIN" --quiet "$@" --eval '${jsEval.replace(/'/g, "'\\''")}'
      `;
      const { stdout } = await this.execInInstance(inst, ['sh', '-c', script], {
        stdin: Buffer.from(spec, 'utf8'),
        timeoutMs: 20_000,
        maxOutputBytes: MAX_QUERY_OUTPUT_BYTES,
      });

      const text = stdout.toString('utf8').trim();
      const jsonLine = text.split(/\r?\n/).reverse().find((l) => l.trim().startsWith('[')) ?? '[]';
      const rawDocs = JSON.parse(jsonLine) as Array<Record<string, unknown>>;
      const truncated = rawDocs.length > limit;
      const rows = rawDocs.slice(0, limit);
      const colSet = new Set<string>();
      for (const doc of rows) {
        if (doc && typeof doc === 'object') {
          for (const k of Object.keys(doc)) colSet.add(k);
        }
      }

      return {
        engine: 'mongodb',
        database: targetDb,
        columns: Array.from(colSet),
        rows,
        rowCount: rows.length,
        truncated,
        durationMs: Math.max(0, Math.round(performance.now() - startedMs)),
      };
    }

    // Redis GET/inspect read-only de uma chave específica
    const key = body.redisKey ?? '';
    if (!key || /[\r\n\0]/.test(key)) {
      throw new ValidationError('Informe uma chave Redis válida para inspeção.');
    }
    const rawDb = body.database?.trim() ?? 'db0';
    const dbIndexMatch = /^db(\d+)$/i.exec(rawDb);
    const dbIndex = dbIndexMatch ? Number.parseInt(dbIndexMatch[1]!, 10) : 0;
    const escapedKey = JSON.stringify(key);

    const metaCmd = `TYPE ${escapedKey}\nTTL ${escapedKey}\n`;
    const redisScript = `
      set --
      if [ -n "$REDIS_PASSWORD" ]; then set -- -a "$REDIS_PASSWORD" --no-auth-warning; fi
      redis-cli "$@" -n ${dbIndex} --raw
    `;
    const { stdout: metaOut } = await this.execInInstance(inst, ['sh', '-c', redisScript], {
      stdin: Buffer.from(metaCmd, 'utf8'),
      timeoutMs: 10_000,
      maxOutputBytes: 64 * 1024,
    });
    const [keyType = 'none', ttlStr = '-2'] = metaOut.toString('utf8').trim().split(/\r?\n/);
    const ttlSeconds = Number.parseInt(ttlStr, 10);

    let readCmd = '';
    if (keyType === 'string') readCmd = `GET ${escapedKey}\n`;
    else if (keyType === 'hash') readCmd = `HGETALL ${escapedKey}\n`;
    else if (keyType === 'list') readCmd = `LRANGE ${escapedKey} 0 ${limit - 1}\n`;
    else if (keyType === 'set') readCmd = `SMEMBERS ${escapedKey}\n`;
    else if (keyType === 'zset') readCmd = `ZRANGE ${escapedKey} 0 ${limit - 1} WITHSCORES\n`;

    let value: unknown = null;
    const rows: Array<Record<string, unknown>> = [];
    let truncated = false;

    if (readCmd) {
      const csvRedisScript = `
        set --
        if [ -n "$REDIS_PASSWORD" ]; then set -- -a "$REDIS_PASSWORD" --no-auth-warning; fi
        redis-cli "$@" -n ${dbIndex} --csv
      `;
      const { stdout: valOut } = await this.execInInstance(
        inst,
        ['sh', '-c', keyType === 'string' ? redisScript : csvRedisScript],
        {
          stdin: Buffer.from(readCmd, 'utf8'),
          timeoutMs: 10_000,
          maxOutputBytes: MAX_QUERY_OUTPUT_BYTES,
        },
      );
      const text = valOut.toString('utf8');
      const parseRedisCsvValues = (raw: string): string[] => {
        const out: string[] = [];
        const src = raw.replace(/\r?\n$/, '');
        let i = 0;
        while (i < src.length) {
          if (src[i] === '"') {
            i += 1;
            let item = '';
            while (i < src.length) {
              if (src[i] === '"' && src[i + 1] === '"') {
                item += '"';
                i += 2;
              } else if (src[i] === '"') {
                i += 1;
                break;
              } else {
                item += src[i++];
              }
            }
            out.push(item);
            if (src[i] === ',') i += 1;
          } else {
            const nextComma = src.indexOf(',', i);
            if (nextComma === -1) {
              const tail = src.slice(i);
              if (tail.length > 0) out.push(tail);
              break;
            }
            out.push(src.slice(i, nextComma));
            i = nextComma + 1;
          }
        }
        return out;
      };

      if (keyType === 'string') {
        value = text.replace(/\r?\n$/, '');
        rows.push({ value });
      } else if (keyType === 'hash') {
        const items = parseRedisCsvValues(text);
        const obj: Record<string, string> = {};
        for (let i = 0; i + 1 < items.length; i += 2) {
          const field = items[i]!;
          const val = items[i + 1]!;
          obj[field] = val;
          if (rows.length < limit) rows.push({ field, value: val });
          else truncated = true;
        }
        value = obj;
      } else if (keyType === 'zset') {
        const items = parseRedisCsvValues(text);
        const arr: Array<{ member: string; score: string }> = [];
        for (let i = 0; i + 1 < items.length; i += 2) {
          const entry = { member: items[i]!, score: items[i + 1]! };
          arr.push(entry);
          rows.push(entry);
        }
        value = arr;
      } else {
        const items = parseRedisCsvValues(text);
        truncated = items.length > limit;
        const sliced = items.slice(0, limit);
        value = sliced;
        sliced.forEach((v, idx) => rows.push({ index: idx, value: v }));
      }
    }

    return {
      engine: 'redis',
      database: `db${dbIndex}`,
      columns: rows[0] ? Object.keys(rows[0]) : ['value'],
      rows,
      rowCount: rows.length,
      truncated,
      durationMs: Math.max(0, Math.round(performance.now() - startedMs)),
      redisMeta: {
        key,
        type: keyType,
        ttlSeconds: Number.isFinite(ttlSeconds) ? ttlSeconds : -2,
        value,
      },
    };
  }
}
