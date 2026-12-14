import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  DockerSaveStackBody,
  DockerStack,
  DockerStackAction,
  DockerStackFilesResponse,
  DockerStackTemplate,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import {
  assertSafeComposeYaml,
  assertValidStackName,
} from '../../domain/policies/docker-validators.js';
import { PathPolicy } from '../../domain/policies/path-policy.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';
import type { DockerService } from './docker.service.js';

const COMPOSE_FILENAMES = ['compose.yml', 'compose.yaml', 'docker-compose.yml', 'docker-compose.yaml'];

function findComposeFileInDir(dir: string): string | null {
  for (const name of COMPOSE_FILENAMES) {
    const candidate = path.join(dir, name);
    try {
      const lstat = fs.lstatSync(candidate);
      if (lstat.isFile() && !lstat.isSymbolicLink()) {
        return candidate;
      }
    } catch {
      // não existe
    }
  }
  return null;
}

/**
 * Gerenciador dinâmico de Stacks Docker Compose:
 * - Descobre automaticamente pastas com docker-compose.yml / compose.yml dentro de APLICACOES_ROOT
 *   e projetos ativos reportados pelos labels do Docker Engine (ZERO hardcode!).
 * - Executa `docker compose` via execFile (shell: false) através do CommandRunner.
 */
export class DockerComposeService {
  private readonly defaultStacksDir: string;

  constructor(
    private readonly aplicacoesRoot: string,
    private readonly docker: DockerService,
    private readonly runner: CommandRunner,
  ) {
    this.defaultStacksDir = path.join(aplicacoesRoot, 'docker-stacks');
  }

  private async scanComposeDirectories(): Promise<Map<string, { dirPath: string; composeFile: string }>> {
    const found = new Map<string, { dirPath: string; composeFile: string }>();
    if (!fs.existsSync(this.aplicacoesRoot)) return found;

    const visit = async (dir: string, depth: number) => {
      if (depth > 2) return;
      let dirents: fs.Dirent[];
      try {
        dirents = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const d of dirents) {
        if (!d.isDirectory() || d.isSymbolicLink()) continue;
        if (d.name === 'node_modules' || d.name === '.git' || d.name === 'dist') continue;
        const sub = path.join(dir, d.name);
        const composeFile = findComposeFileInDir(sub);
        if (composeFile) {
          const stackName = d.name
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '-')
            .replace(/^[^a-z0-9]+/, '');
          if (stackName && !found.has(stackName)) {
            found.set(stackName, { dirPath: sub, composeFile });
          }
        } else if (depth < 2) {
          await visit(sub, depth + 1);
        }
      }
    };

    await visit(this.aplicacoesRoot, 0);
    return found;
  }

  async listStacks(): Promise<DockerStack[]> {
    const [diskStacks, containers] = await Promise.all([
      this.scanComposeDirectories(),
      this.docker.listContainers(false),
    ]);

    const byProject = new Map<
      string,
      { running: number; total: number; services: Set<string> }
    >();

    for (const c of containers) {
      if (!c.composeProject) continue;
      const proj = c.composeProject.toLowerCase();
      const entry = byProject.get(proj) ?? { running: 0, total: 0, services: new Set<string>() };
      entry.total += 1;
      if (c.state === 'running') entry.running += 1;
      if (c.composeService) entry.services.add(c.composeService);
      byProject.set(proj, entry);
    }

    const allNames = new Set<string>([...diskStacks.keys(), ...byProject.keys()]);
    const stacks: DockerStack[] = [];

    for (const name of Array.from(allNames).sort()) {
      const disk = diskStacks.get(name);
      const live = byProject.get(name);
      let yamlServices: string[] = [];
      let hasEnvFile = false;

      if (disk) {
        hasEnvFile = fs.existsSync(path.join(disk.dirPath, '.env'));
        try {
          const content = await fsp.readFile(disk.composeFile, 'utf8');
          yamlServices = assertSafeComposeYaml(content).services;
        } catch {
          // ignore malformed YAML during listing
        }
      }

      const mergedServices = Array.from(
        new Set([...yamlServices, ...(live ? Array.from(live.services) : [])]),
      ).sort();
      const runningServices = live?.running ?? 0;
      const totalServices = Math.max(live?.total ?? 0, yamlServices.length);
      const status: DockerStack['status'] =
        runningServices === 0
          ? 'stopped'
          : totalServices > 0 && runningServices >= totalServices
            ? 'running'
            : 'partial';

      stacks.push({
        name,
        dirPath: disk?.dirPath ?? null,
        composeFile: disk ? path.basename(disk.composeFile) : null,
        editable: Boolean(disk),
        status,
        runningServices,
        totalServices,
        services: mergedServices,
        hasEnvFile,
      });
    }

    return stacks;
  }

  async getStackFiles(rawName: string): Promise<DockerStackFilesResponse> {
    const name = assertValidStackName(rawName);
    const diskStacks = await this.scanComposeDirectories();
    const found = diskStacks.get(name);
    if (!found) {
      throw new NotFoundError(`Stack Compose "${name}" não encontrada em ${this.aplicacoesRoot}.`);
    }

    const composeYaml = await fsp.readFile(found.composeFile, 'utf8');
    const envPath = path.join(found.dirPath, '.env');
    let envContent = '';
    try {
      const envLstat = await fsp.lstat(envPath);
      if (envLstat.isSymbolicLink()) {
        throw new ValidationError('Arquivo .env da stack não pode ser um link simbólico.');
      }
      if (envLstat.isFile()) {
        envContent = await fsp.readFile(envPath, 'utf8');
      }
    } catch (err) {
      if (err instanceof ValidationError) throw err;
    }

    return {
      name,
      composeFile: path.basename(found.composeFile),
      composeYaml,
      envContent,
    };
  }

  async saveStack(body: DockerSaveStackBody): Promise<DockerStackFilesResponse> {
    const name = assertValidStackName(body.name);
    assertSafeComposeYaml(body.composeYaml);

    const diskStacks = await this.scanComposeDirectories();
    const existing = diskStacks.get(name);

    const targetDir = existing
      ? existing.dirPath
      : PathPolicy.resolveSafePath({
          baseDir: this.aplicacoesRoot,
          requestedPath: path.relative(this.aplicacoesRoot, path.join(this.defaultStacksDir, name)),
          rootMode: false,
          sudoActive: false,
          allowMissingLeaf: true,
        });

    await fsp.mkdir(targetDir, { recursive: true });
    const composePath = existing?.composeFile ?? path.join(targetDir, 'compose.yml');
    await fsp.writeFile(composePath, body.composeYaml, 'utf8');

    const envPath = path.join(targetDir, '.env');
    try {
      const existingEnvStat = await fsp.lstat(envPath);
      if (existingEnvStat.isSymbolicLink()) {
        throw new ValidationError('Arquivo .env da stack não pode ser um link simbólico.');
      }
    } catch (err) {
      if (err instanceof ValidationError) throw err;
    }
    if (body.envContent.trim()) {
      await fsp.writeFile(envPath, `${body.envContent.replace(/\r\n/g, '\n').trimEnd()}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await fsp.chmod(envPath, 0o600).catch(() => undefined);
    } else if (fs.existsSync(envPath)) {
      await fsp.writeFile(envPath, '', { encoding: 'utf8', mode: 0o600 });
    }

    return {
      name,
      composeFile: path.basename(composePath),
      composeYaml: body.composeYaml,
      envContent: body.envContent,
    };
  }

  async runAction(rawName: string, action: DockerStackAction): Promise<{ ok: boolean; output: string }> {
    const name = assertValidStackName(rawName);
    const diskStacks = await this.scanComposeDirectories();
    const found = diskStacks.get(name);
    if (!found) {
      throw new NotFoundError(`Stack "${name}" não possui arquivo Compose gerenciado neste host.`);
    }

    // Revalida YAML antes de invocar docker compose
    const yamlText = await fsp.readFile(found.composeFile, 'utf8');
    assertSafeComposeYaml(yamlText);

    const baseArgs = ['compose', '-f', found.composeFile, '-p', name];
    let actionArgs: string[];
    switch (action) {
      case 'up':
        actionArgs = [...baseArgs, 'up', '-d', '--remove-orphans'];
        break;
      case 'down':
        actionArgs = [...baseArgs, 'down'];
        break;
      case 'restart':
        actionArgs = [...baseArgs, 'restart'];
        break;
      case 'pull':
        actionArgs = [...baseArgs, 'pull'];
        break;
      default:
        throw new ValidationError(`Ação Compose inválida: ${action}`);
    }

    const res = await this.runner.run('docker', actionArgs, {
      cwd: found.dirPath,
      timeoutMs: 300_000,
    });
    const combined = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n');
    return { ok: true, output: combined || `docker compose ${action} concluído.` };
  }

  async deleteStack(rawName: string, removeVolumes = false): Promise<void> {
    const name = assertValidStackName(rawName);
    const diskStacks = await this.scanComposeDirectories();
    const found = diskStacks.get(name);
    if (!found) {
      throw new NotFoundError(`Stack "${name}" não encontrada em disco.`);
    }
    const realStacksBase = fs.existsSync(this.defaultStacksDir)
      ? fs.realpathSync(this.defaultStacksDir)
      : path.resolve(this.defaultStacksDir);
    const realTarget = fs.realpathSync(found.dirPath);
    if (!realTarget.startsWith(realStacksBase + path.sep)) {
      throw new ForbiddenError(
        'Por segurança, apenas stacks criadas dentro de docker-stacks/ podem ser excluídas pela UI.',
      );
    }

    // Tenta derrubar containers (e opcionalmente volumes) antes de remover os arquivos
    if (removeVolumes) {
      await this.runner
        .run('docker', ['compose', '-f', found.composeFile, '-p', name, 'down', '-v'], {
          cwd: found.dirPath,
          timeoutMs: 120_000,
        })
        .catch(() => undefined);
    } else {
      await this.runAction(name, 'down').catch(() => undefined);
    }
    await fsp.rm(realTarget, { recursive: true, force: true });
  }

  listTemplates(): DockerStackTemplate[] {
    return [
      {
        id: 'postgres',
        name: 'PostgreSQL 16',
        category: 'Banco de Dados',
        description: 'PostgreSQL 16 Alpine vinculado apenas a 127.0.0.1, com volume persistente e healthcheck.',
        defaultStackName: 'postgres',
        composeYaml: `services:\n  postgres:\n    image: postgres:16-alpine\n    restart: unless-stopped\n    mem_limit: 512m\n    environment:\n      POSTGRES_USER: \${POSTGRES_USER:-admin}\n      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:?Defina POSTGRES_PASSWORD no arquivo .env}\n      POSTGRES_DB: \${POSTGRES_DB:-app}\n    ports:\n      - "127.0.0.1:\${PG_PORT:-5432}:5432"\n    volumes:\n      - pgdata:/var/lib/postgresql/data\n    healthcheck:\n      test: ["CMD-SHELL", "pg_isready -U \${POSTGRES_USER:-admin}"]\n      interval: 15s\n      timeout: 5s\n      retries: 5\nvolumes:\n  pgdata:\n`,
        defaultEnv: 'POSTGRES_USER=admin\nPOSTGRES_PASSWORD=\nPOSTGRES_DB=app\nPG_PORT=5432\n',
      },
      {
        id: 'redis',
        name: 'Redis 7',
        category: 'Cache / Fila',
        description: 'Redis 7 vinculado a 127.0.0.1, com persistência AOF, healthcheck e senha obrigatória.',
        defaultStackName: 'redis',
        composeYaml: `services:\n  redis:\n    image: redis:7-alpine\n    restart: unless-stopped\n    mem_limit: 256m\n    environment:\n      REDIS_PASSWORD: \${REDIS_PASSWORD:?Defina REDIS_PASSWORD no arquivo .env}\n    command: ["sh", "-c", "exec redis-server --appendonly yes --requirepass \\"$$REDIS_PASSWORD\\""]\n    ports:\n      - "127.0.0.1:\${REDIS_PORT:-6379}:6379"\n    volumes:\n      - redisdata:/data\n    healthcheck:\n      test: ["CMD-SHELL", "REDISCLI_AUTH=\\"$$REDIS_PASSWORD\\" redis-cli ping | grep -q PONG"]\n      interval: 15s\n      timeout: 5s\n      retries: 5\nvolumes:\n  redisdata:\n`,
        defaultEnv: 'REDIS_PASSWORD=\nREDIS_PORT=6379\n',
      },
      {
        id: 'mongodb',
        name: 'MongoDB 7',
        category: 'Banco de Dados',
        description: 'MongoDB 7 vinculado a 127.0.0.1 com usuário root, volume persistente e healthcheck.',
        defaultStackName: 'mongodb',
        composeYaml: `services:\n  mongodb:\n    image: mongo:7\n    restart: unless-stopped\n    mem_limit: 768m\n    environment:\n      MONGO_INITDB_ROOT_USERNAME: \${MONGO_USER:-root}\n      MONGO_INITDB_ROOT_PASSWORD: \${MONGO_PASSWORD:?Defina MONGO_PASSWORD no arquivo .env}\n    ports:\n      - "127.0.0.1:\${MONGO_PORT:-27017}:27017"\n    volumes:\n      - mongodata:/data/db\n    healthcheck:\n      test: ["CMD", "mongosh", "--eval", "db.adminCommand('ping')"]\n      interval: 20s\n      timeout: 5s\n      retries: 5\nvolumes:\n  mongodata:\n`,
        defaultEnv: 'MONGO_USER=root\nMONGO_PASSWORD=\nMONGO_PORT=27017\n',
      },
      {
        id: 'n8n',
        name: 'n8n Automação',
        category: 'Automação',
        description: 'Plataforma de automação de workflows self-hosted com volume persistente.',
        defaultStackName: 'n8n',
        composeYaml: `services:\n  n8n:\n    image: n8nio/n8n:latest\n    restart: unless-stopped\n    mem_limit: 768m\n    ports:\n      - "127.0.0.1:\${N8N_PORT:-5678}:5678"\n    environment:\n      GENERIC_TIMEZONE: America/Sao_Paulo\n      TZ: America/Sao_Paulo\n    volumes:\n      - n8n_data:/home/node/.n8n\nvolumes:\n  n8n_data:\n`,
        defaultEnv: 'N8N_PORT=5678\n',
      },
      {
        id: 'uptime-kuma',
        name: 'Uptime Kuma',
        category: 'Monitoramento',
        description: 'Status page e monitoramento complementar de serviços.',
        defaultStackName: 'uptime-kuma',
        composeYaml: `services:\n  uptime-kuma:\n    image: louislam/uptime-kuma:1\n    restart: unless-stopped\n    mem_limit: 384m\n    ports:\n      - "127.0.0.1:\${KUMA_PORT:-3001}:3001"\n    volumes:\n      - kuma_data:/app/data\nvolumes:\n  kuma_data:\n`,
        defaultEnv: 'KUMA_PORT=3001\n',
      },
      {
        id: 'minio',
        name: 'MinIO S3',
        category: 'Storage S3',
        description: 'Object Storage compatível com S3 local para backups e mídia.',
        defaultStackName: 'minio',
        composeYaml: `services:\n  minio:\n    image: minio/minio:latest\n    restart: unless-stopped\n    mem_limit: 512m\n    command: server /data --console-address ":9001"\n    environment:\n      MINIO_ROOT_USER: \${MINIO_USER:-minioadmin}\n      MINIO_ROOT_PASSWORD: \${MINIO_PASSWORD:?Defina MINIO_PASSWORD no arquivo .env}\n    ports:\n      - "127.0.0.1:9000:9000"\n      - "127.0.0.1:9001:9001"\n    volumes:\n      - minio_data:/data\nvolumes:\n  minio_data:\n`,
        defaultEnv: 'MINIO_USER=minioadmin\nMINIO_PASSWORD=\n',
      },
      {
        id: 'grafana',
        name: 'Grafana OSS',
        category: 'Observabilidade',
        description: 'Dashboards avançados Grafana com volume persistente.',
        defaultStackName: 'grafana',
        composeYaml: `services:\n  grafana:\n    image: grafana/grafana-oss:latest\n    restart: unless-stopped\n    mem_limit: 512m\n    ports:\n      - "127.0.0.1:\${GRAFANA_PORT:-3100}:3000"\n    volumes:\n      - grafana_data:/var/lib/grafana\nvolumes:\n  grafana_data:\n`,
        defaultEnv: 'GRAFANA_PORT=3100\n',
      },
      {
        id: 'adminer',
        name: 'Adminer',
        category: 'Banco de Dados',
        description: 'Interface web ultraleve para gerenciar PostgreSQL, MySQL e SQLite.',
        defaultStackName: 'adminer',
        composeYaml: `services:\n  adminer:\n    image: adminer:latest\n    restart: unless-stopped\n    mem_limit: 256m\n    ports:\n      - "127.0.0.1:\${ADMINER_PORT:-8088}:8080"\n`,
        defaultEnv: 'ADMINER_PORT=8088\n',
      },
    ];
  }
}
