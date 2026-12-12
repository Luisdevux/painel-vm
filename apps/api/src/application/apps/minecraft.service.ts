import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type {
  MinecraftBackup,
  MinecraftBackupActionResult,
  MinecraftCandidate,
  MinecraftConfig,
  MinecraftJsonConfigName,
  MinecraftJsonConfigResponse,
  MinecraftMod,
  MinecraftPropertiesResponse,
  MinecraftRconResult,
  MinecraftStatus,
} from '@vmcontrol/shared';
import {
  AppError,
  CommandFailedError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.js';
import {
  assertSafeBackupFileName,
  assertSafeModFileName,
  assertSafeRconCommand,
  assertSafeVerboseArchiveListing,
  parsePropertiesFile,
  serializePropertiesFile,
} from '../../domain/policies/file-archive-policy.js';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import { PathPolicy } from '../../domain/policies/path-policy.js';
import { PanelSettingModel } from '../../infrastructure/database/models/panel-setting.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';

const ZIP_MAGIC_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04]); // PK\x03\x04 (JAR/ZIP)

function formatTimestampForFile(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function matchesWorkloadPod(podName: string, workloadName: string): boolean {
  return podName === workloadName || podName.startsWith(`${workloadName}-`);
}

export class MinecraftService {
  private memoryConfig: MinecraftConfig | null = null;
  private backupOperationRunning = false;

  constructor(
    private readonly aplicacoesRoot: string,
    private readonly mongo: MongoManager,
    private readonly k8sProvider: K8sClientProvider,
    private readonly workloads: K8sWorkloadService,
    private readonly runner: CommandRunner,
  ) {}

  private async loadSavedConfig(): Promise<MinecraftConfig | null> {
    if (this.mongo.isConnected()) {
      try {
        const doc = await PanelSettingModel.findOne({ key: 'global' }).lean();
        if (doc?.minecraftConfig) {
          this.memoryConfig = doc.minecraftConfig;
          return doc.minecraftConfig;
        }
      } catch {
        // fallback memória
      }
    }
    return this.memoryConfig;
  }

  /**
   * Descobre automaticamente workloads Minecraft no K3s pela imagem (ex: itzg/minecraft-server)
   * ou variável EULA=TRUE e inspeciona o volume hostPath montado em /data. ZERO hardcoding!
   */
  async discoverCandidates(): Promise<MinecraftCandidate[]> {
    if (!this.k8sProvider.isAvailable()) return [];
    const { apps } = this.k8sProvider.requireClients();
    const candidates: MinecraftCandidate[] = [];

    try {
      const [depsRes, stsRes] = await Promise.all([
        apps.listDeploymentForAllNamespaces(),
        apps.listStatefulSetForAllNamespaces(),
      ]);

      const inspect = (
        kind: 'deployment' | 'statefulset',
        namespace: string,
        name: string,
        podSpec?: {
          containers?: Array<{
            name: string;
            image?: string;
            env?: Array<{ name: string; value?: string }>;
            volumeMounts?: Array<{ name: string; mountPath: string }>;
          }>;
          volumes?: Array<{ name: string; hostPath?: { path?: string } }>;
        },
      ) => {
        for (const c of podSpec?.containers ?? []) {
          const img = c.image ?? '';
          const hasMinecraftImg = /minecraft/i.test(img);
          const hasEulaEnv = (c.env ?? []).some((e) => e.name === 'EULA');
          if (!hasMinecraftImg && !hasEulaEnv) continue;

          // Tenta localizar hostPath montado em /data
          const dataMount = (c.volumeMounts ?? []).find((m) => m.mountPath === '/data') ?? c.volumeMounts?.[0];
          const vol = dataMount
            ? (podSpec?.volumes ?? []).find((v) => v.name === dataMount.name)
            : undefined;

          candidates.push({
            namespace,
            workloadKind: kind,
            workloadName: name,
            containerName: c.name,
            image: img,
            hostDataPath: vol?.hostPath?.path ?? null,
          });
        }
      };

      for (const d of depsRes.items ?? []) {
        inspect('deployment', d.metadata?.namespace ?? 'default', d.metadata?.name ?? '', d.spec?.template?.spec);
      }
      for (const s of stsRes.items ?? []) {
        inspect('statefulset', s.metadata?.namespace ?? 'default', s.metadata?.name ?? '', s.spec?.template?.spec);
      }
    } catch {
      return [];
    }

    return candidates;
  }

  private async resolveActiveConfig(): Promise<{
    config: MinecraftConfig | null;
    discoveredAutomatically: boolean;
    candidates: MinecraftCandidate[];
  }> {
    const [saved, candidates] = await Promise.all([this.loadSavedConfig(), this.discoverCandidates()]);
    if (saved) {
      return { config: saved, discoveredAutomatically: false, candidates };
    }

    const first = candidates[0];
    if (!first) {
      return { config: null, discoveredAutomatically: false, candidates: [] };
    }

    const serverDir = first.hostDataPath ?? path.join(this.aplicacoesRoot, 'minecraft', first.workloadName);
    const backupsDir = path.join(path.dirname(serverDir), 'backups');

    return {
      config: {
        namespace: first.namespace,
        workloadKind: first.workloadKind,
        workloadName: first.workloadName,
        containerName: first.containerName,
        serverDir,
        backupsDir,
      },
      discoveredAutomatically: true,
      candidates,
    };
  }

  async saveConfig(input: MinecraftConfig): Promise<MinecraftConfig> {
    const realBase = fs.existsSync(this.aplicacoesRoot)
      ? fs.realpathSync(this.aplicacoesRoot)
      : path.resolve(this.aplicacoesRoot);
    const validated: MinecraftConfig = {
      namespace: assertValidK8sName(input.namespace, 'namespace'),
      workloadKind: input.workloadKind,
      workloadName: assertValidK8sName(input.workloadName, input.workloadKind),
      containerName: assertValidK8sName(input.containerName, 'container'),
      serverDir: PathPolicy.resolveSafePath({
        baseDir: this.aplicacoesRoot,
        requestedPath: path.isAbsolute(input.serverDir)
          ? path.relative(realBase, input.serverDir)
          : input.serverDir,
        rootMode: false,
        sudoActive: false,
        allowMissingLeaf: true,
      }),
      backupsDir: PathPolicy.resolveSafePath({
        baseDir: this.aplicacoesRoot,
        requestedPath: path.isAbsolute(input.backupsDir)
          ? path.relative(realBase, input.backupsDir)
          : input.backupsDir,
        rootMode: false,
        sudoActive: false,
        allowMissingLeaf: true,
      }),
    };

    this.memoryConfig = validated;
    if (this.mongo.isConnected()) {
      await PanelSettingModel.findOneAndUpdate(
        { key: 'global' },
        { $set: { minecraftConfig: validated } },
        { upsert: true },
      );
    }
    return validated;
  }

  private async requireConfig(): Promise<MinecraftConfig> {
    const { config } = await this.resolveActiveConfig();
    if (!config) {
      throw new NotFoundError(
        'Nenhum servidor Minecraft configurado ou autodescoberto no cluster. Configure o alvo no Hub Minecraft.',
      );
    }
    return config;
  }

  private resolveInside(dir: string, ...segments: string[]): string {
    return PathPolicy.resolveSafePath({
      baseDir: dir,
      requestedPath: path.join(...segments),
      rootMode: false,
      sudoActive: false,
      allowMissingLeaf: true,
    });
  }

  async getStatus(): Promise<MinecraftStatus> {
    const { config, discoveredAutomatically, candidates } = await this.resolveActiveConfig();
    if (!config) {
      return {
        configured: false,
        discoveredAutomatically: false,
        config: null,
        desiredReplicas: 0,
        readyReplicas: 0,
        podName: null,
        podPhase: null,
        serverDirExists: false,
        backupsDirExists: false,
        modsCount: 0,
        disabledModsCount: 0,
        backupsCount: 0,
        candidates,
      };
    }

    let desiredReplicas = 0;
    let readyReplicas = 0;
    let podName: string | null = null;
    let podPhase: string | null = null;

    if (this.k8sProvider.isAvailable()) {
      try {
        const [wlList, pods] = await Promise.all([
          this.workloads.listWorkloads(config.namespace),
          this.workloads.listPods(config.namespace),
        ]);
        const target = wlList.find(
          (w) => w.kind === config.workloadKind && w.name === config.workloadName,
        );
        if (target) {
          desiredReplicas = target.desiredReplicas;
          readyReplicas = target.readyReplicas;
        }
        const pod =
          pods.find((p) => matchesWorkloadPod(p.name, config.workloadName) && p.phase === 'Running') ??
          pods.find((p) => matchesWorkloadPod(p.name, config.workloadName)) ??
          null;
        if (pod) {
          podName = pod.name;
          podPhase = pod.phase;
        }
      } catch {
        // Degradação graciosa se K3s estiver indisponível
      }
    }

    const serverDirExists = fs.existsSync(config.serverDir);
    const backupsDirExists = fs.existsSync(config.backupsDir);

    const [mods, backups] = await Promise.all([
      serverDirExists ? this.listModsSafe(config) : Promise.resolve([]),
      backupsDirExists ? this.listBackupsSafe(config) : Promise.resolve([]),
    ]);

    return {
      configured: true,
      discoveredAutomatically,
      config,
      desiredReplicas,
      readyReplicas,
      podName,
      podPhase,
      serverDirExists,
      backupsDirExists,
      modsCount: mods.filter((m) => m.enabled).length,
      disabledModsCount: mods.filter((m) => !m.enabled).length,
      backupsCount: backups.length,
      candidates,
    };
  }

  async setPower(action: 'start' | 'stop' | 'restart'): Promise<{ ok: boolean }> {
    const config = await this.requireConfig();
    if (action === 'start') {
      await this.workloads.scaleWorkload(config.workloadKind, config.namespace, config.workloadName, 1);
    } else if (action === 'stop') {
      await this.executeRcon('save-all flush').catch(() => undefined);
      await this.workloads.scaleWorkload(config.workloadKind, config.namespace, config.workloadName, 0);
    } else {
      await this.executeRcon('save-all flush').catch(() => undefined);
      await this.workloads.restartWorkload(config.workloadKind, config.namespace, config.workloadName);
    }
    return { ok: true };
  }

  /**
   * Executa um comando RCON usando @kubernetes/client-node Exec com argv direto ['rcon-cli', cmd] (ZERO shell).
   */
  async executeRcon(rawCommand: string): Promise<MinecraftRconResult> {
    const command = assertSafeRconCommand(rawCommand);
    const status = await this.getStatus();
    if (!status.config) {
      throw new NotFoundError('Servidor Minecraft não configurado.');
    }
    if (!status.podName || status.podPhase !== 'Running') {
      throw new ValidationError('O pod do servidor Minecraft não está em execução.');
    }
    if (!this.k8sProvider.isAvailable()) {
      throw new CommandFailedError('API Kubernetes indisponível.');
    }

    const { exec } = this.k8sProvider.requireClients();
    const chunks: string[] = [];
    const makeCollector = () =>
      new Writable({
        write(chunk: Buffer | string, _enc, cb) {
          chunks.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
          cb();
        },
      });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let k8sWs: { close: () => void } | null = null;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            k8sWs?.close();
          } catch {
            // noop
          }
          reject(new CommandFailedError('Timeout ao aguardar resposta do rcon-cli (15s).'));
        }
      }, 15_000);

      exec
        .exec(
          status.config!.namespace,
          status.podName!,
          status.config!.containerName,
          ['rcon-cli', '--', command],
          makeCollector(),
          makeCollector(),
          null,
          false,
          (st) => {
            clearTimeout(timer);
            if (settled) return;
            settled = true;
            if (st.status && st.status !== 'Success') {
              reject(new ValidationError(st.message || `Falha no rcon-cli (${st.status})`));
            } else {
              resolve();
            }
          },
        )
        .then((wsConn) => {
          if (settled) {
            try {
              wsConn.close();
            } catch {
              // noop
            }
            return;
          }
          k8sWs = wsConn;
          wsConn.on('error', (err: Error) => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              reject(new CommandFailedError(`Erro na sessão RCON: ${err.message}`));
            }
          });
          wsConn.on('close', () => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              resolve();
            }
          });
        })
        .catch((err) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(err);
          }
        });
    });

    // Remove sequências ANSI de cor que o Minecraft emite no RCON
    // eslint-disable-next-line no-control-regex
    const cleanOutput = chunks.join('').replace(/\x1b\[[0-9;]*m/g, '').trim();
    return { command, output: cleanOutput || '(comando enviado sem saída)' };
  }

  // --- MODS ---
  private async listModsSafe(config: MinecraftConfig): Promise<MinecraftMod[]> {
    const modsDir = this.resolveInside(config.serverDir, 'mods');
    const disabledDir = this.resolveInside(config.serverDir, 'mods-disabled');
    const results: MinecraftMod[] = [];

    const scanDir = async (dir: string, enabled: boolean) => {
      if (!fs.existsSync(dir)) return;
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        if (!e.isFile() || !e.name.toLowerCase().endsWith('.jar')) continue;
        const st = await fsp.stat(path.join(dir, e.name));
        results.push({
          fileName: e.name,
          enabled,
          sizeBytes: st.size,
          modifiedAt: st.mtime.toISOString(),
        });
      }
    };

    await Promise.all([scanDir(modsDir, true), scanDir(disabledDir, false)]);
    return results.sort((a, b) => a.fileName.localeCompare(b.fileName, 'en', { sensitivity: 'base' }));
  }

  async listMods(): Promise<MinecraftMod[]> {
    const config = await this.requireConfig();
    return this.listModsSafe(config);
  }

  async toggleMod(fileName: string, enable: boolean): Promise<{ ok: boolean }> {
    const safeName = assertSafeModFileName(fileName);
    const config = await this.requireConfig();
    const modsDir = this.resolveInside(config.serverDir, 'mods');
    const disabledDir = this.resolveInside(config.serverDir, 'mods-disabled');
    await fsp.mkdir(modsDir, { recursive: true });
    await fsp.mkdir(disabledDir, { recursive: true });

    const from = path.join(enable ? disabledDir : modsDir, safeName);
    const to = path.join(enable ? modsDir : disabledDir, safeName);
    if (!fs.existsSync(from)) {
      throw new NotFoundError(`Mod não encontrado: ${safeName}`);
    }
    await fsp.rename(from, to);
    return { ok: true };
  }

  async uploadModStream(
    rawFileName: string,
    stream: Readable & { truncated?: boolean },
  ): Promise<MinecraftMod> {
    let tmpPath: string | null = null;
    try {
      const safeName = assertSafeModFileName(rawFileName);
      const config = await this.requireConfig();
      const modsDir = this.resolveInside(config.serverDir, 'mods');
      await fsp.mkdir(modsDir, { recursive: true });
      const targetPath = this.resolveInside(modsDir, safeName);
      tmpPath = `${targetPath}.uploading-${Date.now()}`;

      await pipeline(stream, fs.createWriteStream(tmpPath, { flags: 'w' }));
      if (stream.truncated) {
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Arquivo .jar excede o limite de upload (512 MiB).');
      }
      // OWASP A04/A08: valida magic bytes ZIP/JAR (PK\x03\x04)
      const fd = await fsp.open(tmpPath, 'r');
      try {
        const header = Buffer.alloc(4);
        await fd.read(header, 0, 4, 0);
        if (!header.equals(ZIP_MAGIC_BYTES)) {
          throw new ValidationError('Arquivo enviado não é um pacote .jar/ZIP válido.');
        }
      } finally {
        await fd.close();
      }
      await fsp.rename(tmpPath, targetPath);
      tmpPath = null;
      const st = await fsp.stat(targetPath);
      return {
        fileName: safeName,
        enabled: true,
        sizeBytes: st.size,
        modifiedAt: st.mtime.toISOString(),
      };
    } catch (err) {
      if (tmpPath) {
        await fsp.unlink(tmpPath).catch(() => undefined);
      }
      stream.resume();
      throw err;
    }
  }

  async deleteMod(fileName: string): Promise<void> {
    const safeName = assertSafeModFileName(fileName);
    const config = await this.requireConfig();
    const candidates = [
      this.resolveInside(config.serverDir, 'mods', safeName),
      this.resolveInside(config.serverDir, 'mods-disabled', safeName),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        await fsp.unlink(p);
        return;
      }
    }
    throw new NotFoundError(`Mod não encontrado: ${safeName}`);
  }

  // --- CONFIGS (server.properties, ops.json, whitelist.json) ---
  private maskPropertiesSecrets(
    raw: string,
    entries: Array<{ key: string; value: string }>,
    revealSecrets: boolean,
  ): { raw: string; entries: Array<{ key: string; value: string }> } {
    if (revealSecrets) return { raw, entries };
    const maskedEntries = entries.map((e) =>
      e.key === 'rcon.password' && e.value ? { key: e.key, value: '••••••••' } : e,
    );
    const maskedRaw = raw.replace(/^(rcon\.password\s*[=:]\s*).+$/gim, '$1••••••••');
    return { raw: maskedRaw, entries: maskedEntries };
  }

  async getProperties(opts?: { revealSecrets?: boolean }): Promise<MinecraftPropertiesResponse> {
    const config = await this.requireConfig();
    const propPath = this.resolveInside(config.serverDir, 'server.properties');
    if (!fs.existsSync(propPath)) {
      return { exists: false, raw: '', entries: [] };
    }
    const raw = await fsp.readFile(propPath, 'utf8');
    const masked = this.maskPropertiesSecrets(raw, parsePropertiesFile(raw), Boolean(opts?.revealSecrets));
    return { exists: true, raw: masked.raw, entries: masked.entries };
  }

  async updateProperties(entries: Array<{ key: string; value: string }>): Promise<MinecraftPropertiesResponse> {
    const config = await this.requireConfig();
    const propPath = this.resolveInside(config.serverDir, 'server.properties');
    const existingRaw = fs.existsSync(propPath) ? await fsp.readFile(propPath, 'utf8') : '';
    const existingEntries = parsePropertiesFile(existingRaw);
    const existingRconPass = existingEntries.find((e) => e.key === 'rcon.password')?.value;
    // Preserva a senha RCON real se o frontend reenviar a máscara sem alterar
    const resolvedEntries = entries.map((e) =>
      e.key === 'rcon.password' && e.value === '••••••••' && existingRconPass !== undefined
        ? { key: e.key, value: existingRconPass }
        : e,
    );
    const nextRaw = serializePropertiesFile(existingRaw, resolvedEntries);
    await fsp.mkdir(path.dirname(propPath), { recursive: true });
    await fsp.writeFile(propPath, nextRaw, 'utf8');
    return { exists: true, raw: nextRaw, entries: parsePropertiesFile(nextRaw) };
  }

  async getJsonConfig(fileName: MinecraftJsonConfigName): Promise<MinecraftJsonConfigResponse> {
    const config = await this.requireConfig();
    const filePath = this.resolveInside(config.serverDir, fileName);
    if (!fs.existsSync(filePath)) {
      return { fileName, exists: false, raw: '[]\n' };
    }
    const raw = await fsp.readFile(filePath, 'utf8');
    return { fileName, exists: true, raw };
  }

  async updateJsonConfig(fileName: MinecraftJsonConfigName, raw: string): Promise<MinecraftJsonConfigResponse> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ValidationError(`JSON inválido em ${fileName}.`);
    }
    if (!Array.isArray(parsed)) {
      throw new ValidationError(`${fileName} deve conter um array JSON.`);
    }
    const formatted = `${JSON.stringify(parsed, null, 2)}\n`;
    const config = await this.requireConfig();
    const filePath = this.resolveInside(config.serverDir, fileName);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, formatted, 'utf8');
    return { fileName, exists: true, raw: formatted };
  }

  // --- BACKUPS & RESTORE (reescritos em Node sem bugs de path do legado!) ---
  private async listBackupsSafe(config: MinecraftConfig): Promise<MinecraftBackup[]> {
    if (!fs.existsSync(config.backupsDir)) return [];
    const entries = await fsp.readdir(config.backupsDir, { withFileTypes: true });
    const list: MinecraftBackup[] = [];

    for (const e of entries) {
      if (!e.isFile()) continue;
      if (!e.name.endsWith('.tar.gz') && !e.name.endsWith('.tgz')) continue;
      const st = await fsp.stat(path.join(config.backupsDir, e.name));
      list.push({
        fileName: e.name,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
        isSafetyBackup: e.name.startsWith('safety_before_restore_') || e.name.startsWith('world_before_restore'),
      });
    }

    return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async listBackups(): Promise<MinecraftBackup[]> {
    const config = await this.requireConfig();
    return this.listBackupsSafe(config);
  }

  async getResolvedBackupSource(): Promise<{ serverDir: string; worldDirs: string[] } | null> {
    const { config } = await this.resolveActiveConfig();
    if (!config || !fs.existsSync(config.serverDir)) return null;
    try {
      const worldDirs = await this.detectWorldFolders(config.serverDir);
      return { serverDir: config.serverDir, worldDirs };
    } catch {
      return { serverDir: config.serverDir, worldDirs: [] };
    }
  }

  private async detectWorldFolders(serverDir: string): Promise<string[]> {
    if (!fs.existsSync(serverDir)) {
      throw new NotFoundError(`Diretório do servidor Minecraft não encontrado: ${serverDir}`);
    }

    const SAFE_WORLD_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,63}$/;
    let levelName = 'world';
    try {
      const propPath = this.resolveInside(serverDir, 'server.properties');
      if (fs.existsSync(propPath)) {
        const entries = parsePropertiesFile(await fsp.readFile(propPath, 'utf8'));
        const configured = entries.find((e) => e.key === 'level-name')?.value.trim();
        if (configured && SAFE_WORLD_NAME_RE.test(configured) && configured !== '.' && configured !== '..') {
          levelName = configured;
        }
      }
    } catch {
      // fallback padrão "world"
    }

    const allowedWorldNames = new Set([levelName, `${levelName}_nether`, `${levelName}_the_end`]);
    const dirents = await fsp.readdir(serverDir, { withFileTypes: true });
    const worldDirs = dirents
      .filter((d) => d.isDirectory() && SAFE_WORLD_NAME_RE.test(d.name) && allowedWorldNames.has(d.name))
      .map((d) => d.name);

    if (worldDirs.length === 0) {
      throw new NotFoundError(
        `Nenhuma pasta de mundo ("${levelName}") encontrada no diretório do servidor.`,
      );
    }
    return worldDirs;
  }

  async createBackup(): Promise<MinecraftBackupActionResult> {
    if (this.backupOperationRunning) {
      throw new AppError(409, 'CONFLICT', 'Já existe uma operação de backup ou restauração em andamento.');
    }
    this.backupOperationRunning = true;
    try {
      const config = await this.requireConfig();
      const worldDirs = await this.detectWorldFolders(config.serverDir);
      await fsp.mkdir(config.backupsDir, { recursive: true });

      const fileName = `world_${formatTimestampForFile()}.tar.gz`;
      const destPath = this.resolveInside(config.backupsDir, fileName);

      // Pausa auto-save via RCON se servidor estiver online (ignora silenciosamente se offline)
      const status = await this.getStatus();
      const wasOnline = Boolean(status.podName && status.podPhase === 'Running');
      if (wasOnline) {
        await this.executeRcon('save-off').catch(() => undefined);
        await this.executeRcon('save-all flush').catch(() => undefined);
        await sleep(1500);
      }

      try {
        const tarRes = await this.runner.run(
          'tar',
          ['-czf', destPath, '-C', config.serverDir, '--', ...worldDirs],
          {
            timeoutMs: 300_000,
            allowNonZeroExit: true,
          },
        );
        // GNU tar retorna exit code 1 apenas como aviso ("file changed as we read it") em mundos vivos
        if ((tarRes.exitCode ?? 0) >= 2 || !fs.existsSync(destPath)) {
          throw new CommandFailedError(
            `Falha ao compactar backup do mundo (tar exit ${tarRes.exitCode ?? 'unknown'}): ${tarRes.stderr.slice(0, 400)}`,
          );
        }
      } catch (err) {
        await fsp.unlink(destPath).catch(() => undefined);
        throw err;
      } finally {
        if (wasOnline) {
          await this.executeRcon('save-on').catch(() => undefined);
        }
      }

      return {
        ok: true,
        fileName,
        safetyBackupFile: null,
        message: `Backup ${fileName} criado com sucesso (${worldDirs.join(', ')}).`,
      };
    } finally {
      this.backupOperationRunning = false;
    }
  }

  async restoreBackup(rawFileName: string): Promise<MinecraftBackupActionResult> {
    if (this.backupOperationRunning) {
      throw new AppError(409, 'CONFLICT', 'Já existe uma operação de backup ou restauração em andamento.');
    }
    this.backupOperationRunning = true;
    const MINECRAFT_MAX_EXTRACTED_BYTES = 20 * 1024 * 1024 * 1024; // 20 GiB para mundos modded SMP
    const MINECRAFT_MAX_ENTRIES = 200_000;
    try {
      const fileName = assertSafeBackupFileName(rawFileName);
      const config = await this.requireConfig();
      const archivePath = this.resolveInside(config.backupsDir, fileName);
      if (!fs.existsSync(archivePath)) {
        throw new NotFoundError(`Arquivo de backup não encontrado: ${fileName}`);
      }

      // 1. OWASP Zip Slip + verificação de symlinks/hardlinks e integridade ANTES de desligar o servidor
      const listRes = await this.runner.run('tar', ['-tvzf', archivePath], {
        timeoutMs: 90_000,
        maxBufferBytes: 32 * 1024 * 1024,
      });
      assertSafeVerboseArchiveListing(listRes.stdout, 'tar', {
        maxExtractedBytes: MINECRAFT_MAX_EXTRACTED_BYTES,
        maxEntries: MINECRAFT_MAX_ENTRIES,
      });

      // 2. Verifica estado anterior e desliga o servidor escalando workload para 0 dentro do try/finally
      const preStatus = await this.getStatus();
      const restoreReplicas = preStatus.desiredReplicas > 0 ? preStatus.desiredReplicas : 0;
      let scaledDown = false;
      let safetyBackupFile: string | null = null;
      let safetyPath: string | null = null;
      let removedCurrentWorlds = false;
      let currentWorldDirs: string[] = [];

      try {
        if (restoreReplicas > 0 || preStatus.podName) {
          if (!this.k8sProvider.isAvailable()) {
            throw new CommandFailedError(
              'API Kubernetes indisponível: impossível desligar o servidor com segurança antes da restauração.',
            );
          }
          await this.executeRcon('save-all flush').catch(() => undefined);
          await this.workloads.scaleWorkload(config.workloadKind, config.namespace, config.workloadName, 0);
          scaledDown = true;

          // Aguarda encerramento confirmado do pod (até 60s) — aborta se ainda estiver rodando para não corromper o mundo
          let terminated = false;
          for (let i = 0; i < 20; i++) {
            const pods = await this.workloads.listPods(config.namespace);
            const alive = pods.some(
              (p) =>
                p.phase !== 'Succeeded' &&
                p.phase !== 'Failed' &&
                matchesWorkloadPod(p.name, config.workloadName),
            );
            if (!alive) {
              terminated = true;
              break;
            }
            await sleep(3000);
          }

          if (!terminated) {
            throw new CommandFailedError(
              'O pod do Minecraft não encerrou dentro de 60s. Restauração abortada para evitar corrupção do mundo.',
            );
          }
        }

        // 3. Cria backup de segurança automático do mundo atual
        currentWorldDirs = await this.detectWorldFolders(config.serverDir).catch(() => []);
        if (currentWorldDirs.length > 0) {
          await fsp.mkdir(config.backupsDir, { recursive: true });
          safetyBackupFile = `safety_before_restore_${formatTimestampForFile()}.tar.gz`;
          safetyPath = this.resolveInside(config.backupsDir, safetyBackupFile);
          await this.runner.run(
            'tar',
            ['-czf', safetyPath, '-C', config.serverDir, '--', ...currentWorldDirs],
            { timeoutMs: 300_000 },
          );
          // Remove pastas de mundo antigas antes de extrair para não misturar chunks órfãos
          for (const wDir of currentWorldDirs) {
            await fsp.rm(this.resolveInside(config.serverDir, wDir), { recursive: true, force: true });
          }
          removedCurrentWorlds = true;
        }

        // 4. Extrai o backup escolhido
        await this.runner.run(
          'tar',
          ['--no-same-owner', '--no-same-permissions', '-xzf', archivePath, '-C', config.serverDir],
          { timeoutMs: 300_000 },
        );
      } catch (err) {
        // Rollback automático limpo a partir do backup de segurança se a extração falhou após apagar o mundo atual
        if (removedCurrentWorlds && safetyPath && fs.existsSync(safetyPath)) {
          for (const wDir of currentWorldDirs) {
            await fsp.rm(this.resolveInside(config.serverDir, wDir), { recursive: true, force: true }).catch(() => undefined);
          }
          await this.runner
            .run(
              'tar',
              ['--no-same-owner', '--no-same-permissions', '-xzf', safetyPath, '-C', config.serverDir],
              { timeoutMs: 300_000 },
            )
            .catch(() => undefined);
        }
        throw err;
      } finally {
        // 5. Restaura a contagem original de réplicas mesmo em caso de timeout ou erro
        if (scaledDown && restoreReplicas > 0) {
          await this.workloads
            .scaleWorkload(config.workloadKind, config.namespace, config.workloadName, restoreReplicas)
            .catch(() => undefined);
        }
      }

      return {
        ok: true,
        fileName,
        safetyBackupFile,
        message: `Mundo restaurado a partir de ${fileName}${safetyBackupFile ? ` (backup de segurança: ${safetyBackupFile})` : ''}.`,
      };
    } finally {
      this.backupOperationRunning = false;
    }
  }

  async prepareBackupDownload(rawFileName: string): Promise<{
    fileName: string;
    sizeBytes: number;
    stream: Readable;
  }> {
    const fileName = assertSafeBackupFileName(rawFileName);
    const config = await this.requireConfig();
    const archivePath = this.resolveInside(config.backupsDir, fileName);
    if (!fs.existsSync(archivePath)) {
      throw new NotFoundError(`Backup não encontrado: ${fileName}`);
    }
    const st = await fsp.stat(archivePath);
    return {
      fileName,
      sizeBytes: st.size,
      stream: fs.createReadStream(archivePath),
    };
  }

  async uploadBackupStream(
    rawFileName: string,
    stream: Readable & { truncated?: boolean },
  ): Promise<MinecraftBackup> {
    let tmpPath: string | null = null;
    try {
      const fileName = assertSafeBackupFileName(rawFileName);
      const config = await this.requireConfig();
      await fsp.mkdir(config.backupsDir, { recursive: true });
      const targetPath = this.resolveInside(config.backupsDir, fileName);
      tmpPath = `${targetPath}.uploading-${Date.now()}`;

      await pipeline(stream, fs.createWriteStream(tmpPath, { flags: 'w' }));
      if (stream.truncated) {
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Arquivo de backup excede o limite de upload (512 MiB).');
      }
      // Verifica integridade tar.gz + Zip Slip + symlinks/hardlinks antes de aceitar o upload
      const listRes = await this.runner.run('tar', ['-tvzf', tmpPath], {
        timeoutMs: 90_000,
        maxBufferBytes: 32 * 1024 * 1024,
      });
      assertSafeVerboseArchiveListing(listRes.stdout, 'tar', {
        maxExtractedBytes: 20 * 1024 * 1024 * 1024,
        maxEntries: 200_000,
      });
      await fsp.rename(tmpPath, targetPath);
      tmpPath = null;
      const st = await fsp.stat(targetPath);
      return {
        fileName,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
        isSafetyBackup:
          fileName.startsWith('safety_before_restore_') || fileName.startsWith('world_before_restore'),
      };
    } catch (err) {
      if (tmpPath) {
        await fsp.unlink(tmpPath).catch(() => undefined);
      }
      stream.resume();
      throw err;
    }
  }

  async deleteBackup(rawFileName: string): Promise<void> {
    const fileName = assertSafeBackupFileName(rawFileName);
    const config = await this.requireConfig();
    const archivePath = this.resolveInside(config.backupsDir, fileName);
    if (!fs.existsSync(archivePath)) {
      throw new NotFoundError(`Backup não encontrado: ${fileName}`);
    }
    await fsp.unlink(archivePath);
  }
}
