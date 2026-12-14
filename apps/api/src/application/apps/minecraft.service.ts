import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type {
  MinecraftBackup,
  MinecraftBackupActionResult,
  MinecraftBannedIpEntry,
  MinecraftBannedPlayerEntry,
  MinecraftCandidate,
  MinecraftConfig,
  MinecraftCrashReportDetail,
  MinecraftCrashReportItem,
  MinecraftDatapackItem,
  MinecraftGracefulPowerBody,
  MinecraftGracefulPowerResult,
  MinecraftIconResult,
  MinecraftJsonConfigName,
  MinecraftJsonConfigResponse,
  MinecraftJvmConfig,
  MinecraftLivePing,
  MinecraftMod,
  MinecraftModrinthInstallBody,
  MinecraftModrinthInstallResult,
  MinecraftModrinthSearchResponse,
  MinecraftOpEntry,
  MinecraftPlayerActionBody,
  MinecraftPlayerActionResult,
  MinecraftPlayersOverview,
  MinecraftPropertiesResponse,
  MinecraftRconResult,
  MinecraftStatus,
  MinecraftWhitelistEntry,
  MinecraftWorldInfo,
} from '@vmcontrol/shared';
import {
  analyzeCrashReport,
  detectServerLoaderAndVersion,
  parseJvmArgs,
} from './minecraft-diagnostics.helper.js';
import { validateMinecraftServerIconBase64 } from './minecraft-icon.policy.js';
import {
  downloadModrinthModJar,
  fetchMinecraftPlayerAvatarPng,
  isModrinthPluginLoader,
  resolveMinecraftPlayerUuid,
  searchModrinthMods,
} from './minecraft-modrinth.service.js';
import { pingMinecraftServer } from './minecraft-slp.client.js';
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
const SAFE_CRASH_FILE_RE = /^[a-zA-Z0-9._-]{1,128}\.(txt|log)$/i;
const SAFE_WORLD_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,63}$/;
const SAFE_DATAPACK_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._()[\] -]{0,120}\.zip$/i;
const SAFE_PLAYER_NAME_RE = /^[a-zA-Z0-9_]{2,16}$/;
const SAFE_IP_RE = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]{3,39}$/;

function isPermissionError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EACCES' || code === 'EPERM';
}

function sanitizeRconMessage(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseRconListOutput(output: string): {
  playersOnline: number;
  playersMax: number;
  names: string[];
} | null {
  const m = /There are (\d+) of a max of (\d+) players online:\s*(.*)$/i.exec(output.trim());
  if (!m) return null;
  const playersOnline = Number.parseInt(m[1] ?? '0', 10) || 0;
  const playersMax = Number.parseInt(m[2] ?? '0', 10) || 0;
  const tail = (m[3] ?? '').trim();
  const names = tail
    ? tail
        .split(',')
        .map((n) => n.trim())
        .filter((n) => SAFE_PLAYER_NAME_RE.test(n))
    : [];
  return { playersOnline, playersMax, names };
}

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
  private gracefulPowerRunning = false;

  constructor(
    private readonly aplicacoesRoot: string,
    private readonly mongo: MongoManager,
    private readonly k8sProvider: K8sClientProvider,
    private readonly workloads: K8sWorkloadService,
    private readonly runner: CommandRunner,
  ) {}

  clearCache(): void {
    this.memoryConfig = null;
  }

  async withBackupLock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.backupOperationRunning) {
      throw new AppError(409, 'CONFLICT', 'Já existe uma operação de backup/restauração do Minecraft em andamento.');
    }
    this.backupOperationRunning = true;
    try {
      return await fn();
    } finally {
      this.backupOperationRunning = false;
    }
  }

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

  private async ensureServerDirSafe(dirPath: string): Promise<void> {
    try {
      await fsp.mkdir(dirPath, { recursive: true });
      return;
    } catch (err) {
      if (!isPermissionError(err)) throw err;
    }
    await this.runner.run('mkdir', ['-p', '--', dirPath], { useSudo: true, timeoutMs: 15_000 });
    await this.runner.run('chmod', ['0775', '--', dirPath], {
      useSudo: true,
      timeoutMs: 10_000,
      allowNonZeroExit: true,
    });
  }

  /**
   * Escreve arquivo dentro do serverDir com fallback seguro via `sudo cp` quando o volume hostPath
   * pertence a outro UID (ex: `opc:opc` UID 1000 em VMs Oracle vs serviço rodando como `ubuntu` UID 1001).
   */
  private async writeServerFileSafe(targetPath: string, data: string | Buffer): Promise<void> {
    await this.ensureServerDirSafe(path.dirname(targetPath));
    try {
      await fsp.writeFile(targetPath, data);
      return;
    } catch (err) {
      if (!isPermissionError(err)) throw err;
    }

    const tmpFile = path.join(os.tmpdir(), `vmc-mc-${crypto.randomBytes(6).toString('hex')}`);
    try {
      await fsp.writeFile(tmpFile, data, { mode: 0o600 });
      await this.runner.run('cp', ['--', tmpFile, targetPath], { useSudo: true, timeoutMs: 30_000 });
      await this.runner.run('chmod', ['0664', '--', targetPath], {
        useSudo: true,
        timeoutMs: 10_000,
        allowNonZeroExit: true,
      });
    } finally {
      await fsp.unlink(tmpFile).catch(() => undefined);
    }
  }

  private async unlinkServerFileSafe(targetPath: string): Promise<void> {
    try {
      await fsp.unlink(targetPath);
      return;
    } catch (err) {
      if (!isPermissionError(err)) throw err;
    }
    await this.runner.run('unlink', ['--', targetPath], { useSudo: true, timeoutMs: 15_000 });
  }

  private async renameServerFileSafe(fromPath: string, toPath: string): Promise<void> {
    await this.ensureServerDirSafe(path.dirname(toPath));
    try {
      await fsp.rename(fromPath, toPath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (!isPermissionError(err) && code !== 'EXDEV') throw err;
    }
    await this.runner.run('cp', ['--', fromPath, toPath], { useSudo: true, timeoutMs: 60_000 });
    await this.runner.run('chmod', ['0664', '--', toPath], {
      useSudo: true,
      timeoutMs: 10_000,
      allowNonZeroExit: true,
    });
    await this.unlinkServerFileSafe(fromPath);
  }

  private async readServerPort(serverDir: string): Promise<number> {
    try {
      const propPath = this.resolveInside(serverDir, 'server.properties');
      if (!fs.existsSync(propPath)) return 25565;
      const entries = parsePropertiesFile(await fsp.readFile(propPath, 'utf8'));
      const raw = entries.find((e) => e.key === 'server-port')?.value.trim();
      const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) return parsed;
    } catch {
      // default 25565
    }
    return 25565;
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
        podIp: null,
        serverPort: 25565,
        hasIcon: false,
        detectedLoader: null,
        detectedMcVersion: null,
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
    let podIp: string | null = null;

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
          podIp = pod.podIp ?? null;
        }
      } catch {
        // Degradação graciosa se K3s estiver indisponível
      }
    }

    const serverDirExists = fs.existsSync(config.serverDir);
    const backupsDirExists = fs.existsSync(config.backupsDir);
    const hasIcon = serverDirExists && fs.existsSync(path.join(config.serverDir, 'server-icon.png'));

    const [mods, backups, serverPort, detected] = await Promise.all([
      serverDirExists ? this.listModsSafe(config) : Promise.resolve([]),
      backupsDirExists ? this.listBackupsSafe(config) : Promise.resolve([]),
      serverDirExists ? this.readServerPort(config.serverDir) : Promise.resolve(25565),
      serverDirExists
        ? detectServerLoaderAndVersion(config.serverDir)
        : Promise.resolve({ loader: null, mcVersion: null }),
    ]);

    return {
      configured: true,
      discoveredAutomatically,
      config,
      desiredReplicas,
      readyReplicas,
      podName,
      podPhase,
      podIp,
      serverPort,
      hasIcon,
      detectedLoader: detected.loader,
      detectedMcVersion: detected.mcVersion,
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
    await this.ensureServerDirSafe(modsDir);
    await this.ensureServerDirSafe(disabledDir);

    const from = path.join(enable ? disabledDir : modsDir, safeName);
    const to = path.join(enable ? modsDir : disabledDir, safeName);
    if (!fs.existsSync(from)) {
      throw new NotFoundError(`Mod não encontrado: ${safeName}`);
    }
    await this.renameServerFileSafe(from, to);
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
      await fsp.mkdir(modsDir, { recursive: true }).catch(() => undefined);
      const targetPath = this.resolveInside(modsDir, safeName);
      tmpPath = path.join(os.tmpdir(), `vmc-mod-${crypto.randomBytes(6).toString('hex')}.jar`);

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
      await this.renameServerFileSafe(tmpPath, targetPath);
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
        await this.unlinkServerFileSafe(p);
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

  async updateProperties(
    entries: Array<{ key: string; value: string }>,
    opts?: { merge?: boolean },
  ): Promise<MinecraftPropertiesResponse> {
    if (entries.length === 0) {
      throw new ValidationError('Lista de propriedades vazia: recusei gravar para proteger server.properties.');
    }
    const config = await this.requireConfig();
    const propPath = this.resolveInside(config.serverDir, 'server.properties');
    const existingRaw = fs.existsSync(propPath) ? await fsp.readFile(propPath, 'utf8') : '';
    const existingEntries = parsePropertiesFile(existingRaw);
    const existingRconPass = existingEntries.find((e) => e.key === 'rcon.password')?.value;

    let finalInput = entries;
    if (opts?.merge && existingEntries.length > 0) {
      const patchMap = new Map(entries.map((e) => [e.key, e.value]));
      const merged = existingEntries.map((e) =>
        patchMap.has(e.key) ? { key: e.key, value: patchMap.get(e.key)! } : e,
      );
      const existingKeys = new Set(existingEntries.map((e) => e.key));
      for (const e of entries) {
        if (!existingKeys.has(e.key)) merged.push(e);
      }
      finalInput = merged;
    }

    // Preserva a senha RCON real se o frontend reenviar a máscara sem alterar
    const resolvedEntries = finalInput.map((e) =>
      e.key === 'rcon.password' && e.value === '••••••••' && existingRconPass !== undefined
        ? { key: e.key, value: existingRconPass }
        : e,
    );
    const nextRaw = serializePropertiesFile(existingRaw, resolvedEntries);
    await this.writeServerFileSafe(propPath, nextRaw);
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
    await this.writeServerFileSafe(filePath, formatted);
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
        const runTarExtract = async (srcArchive: string) => {
          try {
            await this.runner.run(
              'tar',
              ['--no-same-owner', '--no-same-permissions', '-xzf', srcArchive, '-C', config.serverDir],
              { timeoutMs: 300_000 },
            );
          } catch {
            await this.runner.run(
              'tar',
              ['--no-same-owner', '--no-same-permissions', '-xzf', srcArchive, '-C', config.serverDir],
              { useSudo: true, timeoutMs: 300_000 },
            );
          }
        };

        currentWorldDirs = await this.detectWorldFolders(config.serverDir).catch(() => []);
        if (currentWorldDirs.length > 0) {
          await this.ensureServerDirSafe(config.backupsDir);
          safetyBackupFile = `safety_before_restore_${formatTimestampForFile()}.tar.gz`;
          safetyPath = this.resolveInside(config.backupsDir, safetyBackupFile);
          try {
            await this.runner.run(
              'tar',
              ['-czf', safetyPath, '-C', config.serverDir, '--', ...currentWorldDirs],
              { timeoutMs: 300_000 },
            );
          } catch {
            await this.runner.run(
              'tar',
              ['-czf', safetyPath, '-C', config.serverDir, '--', ...currentWorldDirs],
              { useSudo: true, timeoutMs: 300_000 },
            );
          }
          // Remove pastas de mundo antigas antes de extrair para não misturar chunks órfãos
          for (const wDir of currentWorldDirs) {
            const wPath = this.resolveInside(config.serverDir, wDir);
            try {
              await fsp.rm(wPath, { recursive: true, force: true });
            } catch (rmErr) {
              if (!isPermissionError(rmErr)) throw rmErr;
              await this.runner.run('chmod', ['-R', '0775', '--', wPath], {
                useSudo: true,
                timeoutMs: 30_000,
                allowNonZeroExit: true,
              });
              await fsp.rm(wPath, { recursive: true, force: true }).catch(() => undefined);
            }
          }
          removedCurrentWorlds = true;
        }

        // 4. Extrai o backup escolhido
        await runTarExtract(archivePath);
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
              { useSudo: true, timeoutMs: 300_000 },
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
      await this.ensureServerDirSafe(config.backupsDir);
      const targetPath = this.resolveInside(config.backupsDir, fileName);
      tmpPath = path.join(os.tmpdir(), `vmc-bkp-up-${crypto.randomBytes(6).toString('hex')}.tar.gz`);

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
      await this.renameServerFileSafe(tmpPath, targetPath);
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
    await this.unlinkServerFileSafe(archivePath);
  }

  // --- SUPER HUB MINECRAFT: LIVE SLP PING ---
  async getLivePing(): Promise<MinecraftLivePing> {
    const status = await this.getStatus();
    const port = status.serverPort || 25565;
    if (!status.configured || !status.config) {
      return {
        online: false,
        host: null,
        port,
        latencyMs: null,
        versionName: null,
        protocol: null,
        motdRaw: '',
        motdPlain: '',
        playersOnline: 0,
        playersMax: 0,
        playersSample: [],
        hasFavicon: false,
        source: 'offline',
        error: 'Servidor Minecraft não configurado.',
      };
    }

    const targets: string[] = [];
    if (status.podIp) targets.push(status.podIp);
    // Só sonda 127.0.0.1 se o pod estiver Running ou se o K8s estiver indisponível (evita falso online de outro serviço local)
    if (!status.podName || status.podPhase === 'Running') {
      targets.push('127.0.0.1');
    }

    let lastError: string | null = null;
    for (const host of targets) {
      const res = await pingMinecraftServer(host, port, 2_500);
      if (res.online) {
        return {
          ...res,
          source: 'slp',
        };
      }
      lastError = res.error;
    }

    // Fallback via RCON `list` se o pod estiver Running mas porta TCP não acessível do host
    if (status.podName && status.podPhase === 'Running') {
      try {
        const listRes = await this.executeRcon('list');
        const parsed = parseRconListOutput(listRes.output);
        if (parsed) {
          return {
            online: true,
            host: status.podIp,
            port,
            latencyMs: null,
            versionName: status.detectedMcVersion
              ? `${status.detectedLoader ? `${status.detectedLoader} ` : ''}${status.detectedMcVersion}`
              : null,
            protocol: null,
            motdRaw: '',
            motdPlain: '',
            playersOnline: parsed.playersOnline,
            playersMax: parsed.playersMax,
            playersSample: parsed.names.map((name) => ({ name, id: '' })),
            hasFavicon: status.hasIcon,
            source: 'rcon',
            error: null,
          };
        }
      } catch {
        // segue como offline
      }
    }

    return {
      online: false,
      host: status.podIp,
      port,
      latencyMs: null,
      versionName: null,
      protocol: null,
      motdRaw: '',
      motdPlain: '',
      playersOnline: 0,
      playersMax: 0,
      playersSample: [],
      hasFavicon: status.hasIcon,
      source: 'offline',
      error: lastError ?? 'Servidor offline ou iniciando.',
    };
  }

  // --- SUPER HUB MINECRAFT: SERVER ICON (64×64 PNG) ---
  async getServerIcon(): Promise<{ buffer: Buffer; updatedAt: string; sizeBytes: number }> {
    const config = await this.requireConfig();
    const iconPath = this.resolveInside(config.serverDir, 'server-icon.png');
    if (!fs.existsSync(iconPath)) {
      throw new NotFoundError('Nenhum server-icon.png configurado neste servidor.');
    }
    const [buffer, st] = await Promise.all([fsp.readFile(iconPath), fsp.stat(iconPath)]);
    return {
      buffer,
      updatedAt: st.mtime.toISOString(),
      sizeBytes: st.size,
    };
  }

  async uploadServerIcon(dataBase64: string): Promise<MinecraftIconResult> {
    const validated = validateMinecraftServerIconBase64(dataBase64);
    const config = await this.requireConfig();
    const iconPath = this.resolveInside(config.serverDir, 'server-icon.png');
    await this.writeServerFileSafe(iconPath, validated.buffer);
    const st = await fsp.stat(iconPath);
    return {
      ok: true,
      exists: true,
      sizeBytes: st.size,
      width: validated.width,
      height: validated.height,
      updatedAt: st.mtime.toISOString(),
    };
  }

  async deleteServerIcon(): Promise<MinecraftIconResult> {
    const config = await this.requireConfig();
    const iconPath = this.resolveInside(config.serverDir, 'server-icon.png');
    if (fs.existsSync(iconPath)) {
      await this.unlinkServerFileSafe(iconPath);
    }
    return {
      ok: true,
      exists: false,
      sizeBytes: 0,
      width: 0,
      height: 0,
      updatedAt: null,
    };
  }

  // --- SUPER HUB MINECRAFT: GRACEFUL POWER COM COUNTDOWN IN-GAME ---
  async gracefulPower(body: MinecraftGracefulPowerBody): Promise<MinecraftGracefulPowerResult> {
    const status = await this.getStatus();
    if (!status.configured || !status.config) {
      throw new NotFoundError('Servidor Minecraft não configurado.');
    }
    if (this.gracefulPowerRunning) {
      throw new AppError(409, 'CONFLICT', 'Já existe um desligamento/reinício gracioso em contagem regressiva.');
    }
    if (this.backupOperationRunning) {
      throw new AppError(409, 'CONFLICT', 'Aguarde o término do backup/restauração antes de reiniciar ou desligar.');
    }

    const isRunning = Boolean(status.podName && status.podPhase === 'Running');
    if (!isRunning || body.countdownSeconds <= 0) {
      await this.setPower(body.action);
      return {
        ok: true,
        action: body.action,
        countdownSeconds: 0,
        scheduled: false,
        message:
          body.action === 'restart'
            ? 'Reinício imediato enviado ao servidor.'
            : 'Desligamento imediato enviado ao servidor.',
      };
    }

    const reason = body.reason ? sanitizeRconMessage(body.reason) : '';
    const verb = body.action === 'restart' ? 'reiniciar' : 'desligar';
    const totalSeconds = body.countdownSeconds;
    const deadlineMs = Date.now() + totalSeconds * 1000;
    this.gracefulPowerRunning = true;

    void (async () => {
      try {
        const checkpoints = [totalSeconds, 60, 30, 15, 10, 5, 3, 2, 1]
          .filter((s, idx, arr) => s <= totalSeconds && s > 0 && arr.indexOf(s) === idx)
          .sort((a, b) => b - a);

        for (const mark of checkpoints) {
          const targetMs = deadlineMs - mark * 1000;
          const waitMs = targetMs - Date.now();
          if (waitMs > 0) await sleep(waitMs);
          if (Date.now() > deadlineMs + 500) break;
          const msg = `[VM Control] O servidor vai ${verb} em ${mark}s${reason ? ` (${reason})` : ''}.`;
          await Promise.allSettled([
            this.executeRcon(`say ${msg}`),
            this.executeRcon(
              `title @a actionbar ${JSON.stringify({ text: `Servidor vai ${verb} em ${mark}s`, color: 'gold' })}`,
            ),
          ]);
        }

        const tailMs = deadlineMs - Date.now();
        if (tailMs > 0) await sleep(tailMs);

        await this.executeRcon(
          `say [VM Control] Salvando mundo e iniciando ${body.action === 'restart' ? 'reinicio' : 'desligamento'}...`,
        ).catch(() => undefined);
        // setPower já executa save-all flush antes de reiniciar/desligar
        await this.setPower(body.action);
      } catch {
        // falha silenciosa em background já registrada se aplicável
      } finally {
        this.gracefulPowerRunning = false;
      }
    })();

    return {
      ok: true,
      action: body.action,
      countdownSeconds: totalSeconds,
      scheduled: true,
      message: `Contagem regressiva de ${totalSeconds}s iniciada in-game antes de ${verb} o servidor.`,
    };
  }

  // --- SUPER HUB MINECRAFT: JOGADORES, ACLS & AVATARES ---
  private async readJsonArraySafe<T>(filePath: string): Promise<T[]> {
    if (!fs.existsSync(filePath)) return [];
    try {
      const raw = await fsp.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }

  async getPlayersOverview(): Promise<MinecraftPlayersOverview> {
    const config = await this.requireConfig();
    const [ping, whitelistRaw, opsRaw, bannedRaw, bannedIpsRaw, usercacheRaw, props] =
      await Promise.all([
        this.getLivePing(),
        this.readJsonArraySafe<Record<string, unknown>>(this.resolveInside(config.serverDir, 'whitelist.json')),
        this.readJsonArraySafe<Record<string, unknown>>(this.resolveInside(config.serverDir, 'ops.json')),
        this.readJsonArraySafe<Record<string, unknown>>(
          this.resolveInside(config.serverDir, 'banned-players.json'),
        ),
        this.readJsonArraySafe<Record<string, unknown>>(this.resolveInside(config.serverDir, 'banned-ips.json')),
        this.readJsonArraySafe<Record<string, unknown>>(this.resolveInside(config.serverDir, 'usercache.json')),
        this.getProperties({ revealSecrets: false }).catch(() => ({ exists: false, raw: '', entries: [] })),
      ]);

    const whitelist: MinecraftWhitelistEntry[] = whitelistRaw
      .filter((x) => typeof x.name === 'string')
      .map((x) => ({
        name: String(x.name),
        uuid: typeof x.uuid === 'string' ? x.uuid : '',
      }));

    const ops: MinecraftOpEntry[] = opsRaw
      .filter((x) => typeof x.name === 'string')
      .map((x) => ({
        name: String(x.name),
        uuid: typeof x.uuid === 'string' ? x.uuid : '',
        level:
          typeof x.level === 'number' && x.level >= 1 && x.level <= 4 ? Math.trunc(x.level) : 4,
        bypassesPlayerLimit: Boolean(x.bypassesPlayerLimit),
      }));

    const bannedPlayers: MinecraftBannedPlayerEntry[] = bannedRaw
      .filter((x) => typeof x.name === 'string')
      .map((x) => ({
        name: String(x.name),
        uuid: typeof x.uuid === 'string' ? x.uuid : '',
        created: typeof x.created === 'string' ? x.created : undefined,
        source: typeof x.source === 'string' ? x.source : undefined,
        expires: typeof x.expires === 'string' ? x.expires : undefined,
        reason: typeof x.reason === 'string' ? x.reason : undefined,
      }));

    const bannedIps: MinecraftBannedIpEntry[] = bannedIpsRaw
      .filter((x) => typeof x.ip === 'string')
      .map((x) => ({
        ip: String(x.ip),
        created: typeof x.created === 'string' ? x.created : undefined,
        source: typeof x.source === 'string' ? x.source : undefined,
        expires: typeof x.expires === 'string' ? x.expires : undefined,
        reason: typeof x.reason === 'string' ? x.reason : undefined,
      }));

    const recentPlayers = usercacheRaw
      .filter((x) => typeof x.name === 'string' && typeof x.uuid === 'string')
      .slice(0, 60)
      .map((x) => ({
        name: String(x.name),
        uuid: String(x.uuid),
        expiresOn: typeof x.expiresOn === 'string' ? x.expiresOn : undefined,
      }));

    // Combina sample do SLP com RCON `list` se houver jogadores online ausentes no sample
    const onlineMap = new Map<string, { name: string; uuid: string | null }>();
    for (const p of ping.playersSample) {
      if (p.name && !/^anonymous/i.test(p.name)) {
        onlineMap.set(p.name.toLowerCase(), { name: p.name, uuid: p.id || null });
      }
    }
    if (ping.online && ping.playersOnline > onlineMap.size) {
      const rconList = await this.executeRcon('list').catch(() => null);
      const parsed = rconList ? parseRconListOutput(rconList.output) : null;
      if (parsed) {
        for (const name of parsed.names) {
          if (!onlineMap.has(name.toLowerCase())) {
            const cached = recentPlayers.find((r) => r.name.toLowerCase() === name.toLowerCase());
            onlineMap.set(name.toLowerCase(), { name, uuid: cached?.uuid ?? null });
          }
        }
      }
    }

    const opByName = new Map(ops.map((o) => [o.name.toLowerCase(), o]));
    const wlSet = new Set(whitelist.map((w) => w.name.toLowerCase()));
    const onlinePlayers = Array.from(onlineMap.values()).map((p) => {
      const op = opByName.get(p.name.toLowerCase());
      return {
        name: p.name,
        uuid: p.uuid,
        isOp: Boolean(op),
        opLevel: op?.level ?? null,
        isWhitelisted: wlSet.has(p.name.toLowerCase()),
      };
    });

    const wlProp = props.entries.find((e) => e.key === 'white-list')?.value.trim().toLowerCase();
    const whitelistEnabled = wlProp === 'true';

    return {
      online: ping.online,
      playersOnline: Math.max(ping.playersOnline, onlinePlayers.length),
      playersMax: ping.playersMax,
      onlinePlayers,
      whitelistEnabled,
      whitelist,
      ops,
      bannedPlayers,
      bannedIps,
      recentPlayers,
    };
  }

  async getPlayerAvatar(nameOrUuid: string): Promise<Buffer | null> {
    return fetchMinecraftPlayerAvatarPng(nameOrUuid);
  }

  async executePlayerAction(body: MinecraftPlayerActionBody): Promise<MinecraftPlayerActionResult> {
    const config = await this.requireConfig();
    const isIpAction = body.action === 'ban-ip' || body.action === 'pardon-ip';
    const target = body.target.trim();
    if (isIpAction) {
      if (!SAFE_IP_RE.test(target)) {
        throw new ValidationError('Endereço IP inválido para ban-ip/pardon-ip.');
      }
    } else if (!SAFE_PLAYER_NAME_RE.test(target)) {
      throw new ValidationError('Nome de jogador inválido (use 2-16 caracteres alfanuméricos ou _).');
    }

    const reason = body.reason ? sanitizeRconMessage(body.reason) : '';
    const status = await this.getStatus();
    const isOnline = Boolean(status.podName && status.podPhase === 'Running');

    // Ações estritamente em tempo real (requerem servidor online)
    if (body.action === 'kick' || body.action === 'gamemode' || body.action === 'whisper' || body.action === 'tp') {
      if (!isOnline) {
        throw new ValidationError('O servidor Minecraft precisa estar online para esta ação em tempo real.');
      }
      let cmd = '';
      if (body.action === 'kick') {
        cmd = reason ? `kick ${target} ${reason}` : `kick ${target}`;
      } else if (body.action === 'gamemode') {
        const gm = body.gamemode ?? 'survival';
        cmd = `gamemode ${gm} ${target}`;
      } else if (body.action === 'whisper') {
        const msg = body.message ? sanitizeRconMessage(body.message) : '';
        if (!msg) throw new ValidationError('Informe a mensagem para enviar ao jogador.');
        cmd = `tell ${target} ${msg}`;
      } else {
        const dest = body.destination?.trim() ?? '';
        if (!SAFE_PLAYER_NAME_RE.test(dest)) {
          throw new ValidationError('Informe um jogador de destino válido para teleporte.');
        }
        cmd = `tp ${target} ${dest}`;
      }
      const res = await this.executeRcon(cmd);
      return { ok: true, action: body.action, target, output: res.output, appliedVia: 'rcon' };
    }

    // Ações persistentes (RCON quando online; edição direta dos JSONs quando offline)
    const rconCmdMap: Record<string, string> = {
      op: `op ${target}`,
      deop: `deop ${target}`,
      'whitelist-add': `whitelist add ${target}`,
      'whitelist-remove': `whitelist remove ${target}`,
      ban: reason ? `ban ${target} ${reason}` : `ban ${target}`,
      pardon: `pardon ${target}`,
      'ban-ip': reason ? `ban-ip ${target} ${reason}` : `ban-ip ${target}`,
      'pardon-ip': `pardon-ip ${target}`,
    };

    if (isOnline) {
      const cmd = rconCmdMap[body.action]!;
      const res = await this.executeRcon(cmd);
      // Se opLevel custom (1..3) foi pedido, ajusta ops.json após o RCON
      if (body.action === 'op' && body.opLevel && body.opLevel !== 4) {
        const opsPath = this.resolveInside(config.serverDir, 'ops.json');
        const currentOps = await this.readJsonArraySafe<MinecraftOpEntry>(opsPath);
        const updated = currentOps.map((o) =>
          o.name.toLowerCase() === target.toLowerCase() ? { ...o, level: body.opLevel! } : o,
        );
        await this.writeServerFileSafe(opsPath, `${JSON.stringify(updated, null, 2)}\n`);
        return { ok: true, action: body.action, target, output: res.output, appliedVia: 'both' };
      }
      return { ok: true, action: body.action, target, output: res.output, appliedVia: 'rcon' };
    }

    // Servidor offline: respeita online-mode=false em server.properties (gera UUID v3 OfflinePlayer:<name>)
    const resolveOfflineSafeUuid = async (username: string) => {
      let onlineMode = true;
      try {
        const propPath = this.resolveInside(config.serverDir, 'server.properties');
        if (fs.existsSync(propPath)) {
          const entries = parsePropertiesFile(await fsp.readFile(propPath, 'utf8'));
          const om = entries.find((e) => e.key === 'online-mode')?.value.trim().toLowerCase();
          if (om === 'false') onlineMode = false;
        }
      } catch {
        // assume online-mode=true
      }
      if (!onlineMode) {
        const clean = username.trim();
        const md5 = crypto.createHash('md5').update(`OfflinePlayer:${clean}`, 'utf8').digest();
        md5[6] = (md5[6]! & 0x0f) | 0x30;
        md5[8] = (md5[8]! & 0x3f) | 0x80;
        const hex = md5.toString('hex');
        return {
          uuid: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
          name: clean,
          source: 'offline' as const,
        };
      }
      return resolveMinecraftPlayerUuid(username);
    };

    if (body.action === 'whitelist-add' || body.action === 'whitelist-remove') {
      const p = this.resolveInside(config.serverDir, 'whitelist.json');
      const list = await this.readJsonArraySafe<MinecraftWhitelistEntry>(p);
      let next: MinecraftWhitelistEntry[];
      if (body.action === 'whitelist-add') {
        const resolved = await resolveOfflineSafeUuid(target);
        next = [
          ...list.filter((e) => e.name.toLowerCase() !== resolved.name.toLowerCase()),
          { uuid: resolved.uuid, name: resolved.name },
        ];
      } else {
        next = list.filter((e) => e.name.toLowerCase() !== target.toLowerCase());
      }
      await this.writeServerFileSafe(p, `${JSON.stringify(next, null, 2)}\n`);
      return {
        ok: true,
        action: body.action,
        target,
        output: `whitelist.json atualizado com servidor offline.`,
        appliedVia: 'file',
      };
    }

    if (body.action === 'op' || body.action === 'deop') {
      const p = this.resolveInside(config.serverDir, 'ops.json');
      const list = await this.readJsonArraySafe<MinecraftOpEntry>(p);
      let next: MinecraftOpEntry[];
      if (body.action === 'op') {
        const resolved = await resolveOfflineSafeUuid(target);
        next = [
          ...list.filter((e) => e.name.toLowerCase() !== resolved.name.toLowerCase()),
          {
            uuid: resolved.uuid,
            name: resolved.name,
            level: body.opLevel ?? 4,
            bypassesPlayerLimit: false,
          },
        ];
      } else {
        next = list.filter((e) => e.name.toLowerCase() !== target.toLowerCase());
      }
      await this.writeServerFileSafe(p, `${JSON.stringify(next, null, 2)}\n`);
      return {
        ok: true,
        action: body.action,
        target,
        output: `ops.json atualizado com servidor offline.`,
        appliedVia: 'file',
      };
    }

    if (body.action === 'ban' || body.action === 'pardon') {
      const p = this.resolveInside(config.serverDir, 'banned-players.json');
      const list = await this.readJsonArraySafe<MinecraftBannedPlayerEntry>(p);
      let next: MinecraftBannedPlayerEntry[];
      if (body.action === 'ban') {
        const resolved = await resolveOfflineSafeUuid(target);
        next = [
          ...list.filter((e) => e.name.toLowerCase() !== resolved.name.toLowerCase()),
          {
            uuid: resolved.uuid,
            name: resolved.name,
            created: new Date().toISOString(),
            source: 'VM Control',
            expires: 'forever',
            reason: reason || 'Banido pelo administrador',
          },
        ];
      } else {
        next = list.filter((e) => e.name.toLowerCase() !== target.toLowerCase());
      }
      await this.writeServerFileSafe(p, `${JSON.stringify(next, null, 2)}\n`);
      return {
        ok: true,
        action: body.action,
        target,
        output: `banned-players.json atualizado com servidor offline.`,
        appliedVia: 'file',
      };
    }

    // ban-ip / pardon-ip offline
    const ipPath = this.resolveInside(config.serverDir, 'banned-ips.json');
    const ipList = await this.readJsonArraySafe<MinecraftBannedIpEntry>(ipPath);
    const nextIps =
      body.action === 'ban-ip'
        ? [
            ...ipList.filter((e) => e.ip !== target),
            {
              ip: target,
              created: new Date().toISOString(),
              source: 'VM Control',
              expires: 'forever',
              reason: reason || 'IP banido pelo administrador',
            },
          ]
        : ipList.filter((e) => e.ip !== target);
    await this.writeServerFileSafe(ipPath, `${JSON.stringify(nextIps, null, 2)}\n`);
    return {
      ok: true,
      action: body.action,
      target,
      output: `banned-ips.json atualizado com servidor offline.`,
      appliedVia: 'file',
    };
  }

  // --- SUPER HUB MINECRAFT: MODRINTH ---
  async searchModrinth(params: {
    query: string;
    gameVersion?: string;
    loader?: string;
  }): Promise<MinecraftModrinthSearchResponse> {
    const config = await this.requireConfig();
    const detected = await detectServerLoaderAndVersion(config.serverDir);
    return searchModrinthMods({
      query: params.query,
      gameVersion: params.gameVersion !== undefined ? params.gameVersion : detected.mcVersion,
      loader: params.loader !== undefined ? params.loader : detected.loader,
    });
  }

  async installModrinthMod(body: MinecraftModrinthInstallBody): Promise<MinecraftModrinthInstallResult> {
    const config = await this.requireConfig();
    const detected = await detectServerLoaderAndVersion(config.serverDir);
    const effectiveLoader = body.loader || detected.loader;
    const downloaded = await downloadModrinthModJar({
      projectId: body.projectId,
      gameVersion: body.gameVersion || detected.mcVersion,
      loader: effectiveLoader,
    });
    const targetSubDir = isModrinthPluginLoader(effectiveLoader) ? 'plugins' : 'mods';
    const destDir = this.resolveInside(config.serverDir, targetSubDir);
    const targetPath = this.resolveInside(destDir, downloaded.fileName);
    await this.writeServerFileSafe(targetPath, downloaded.buffer);
    return {
      ok: true,
      projectTitle: downloaded.projectTitle,
      versionNumber: downloaded.versionNumber,
      fileName: downloaded.fileName,
      sizeBytes: downloaded.buffer.length,
      sha512Verified: downloaded.sha512Verified,
    };
  }

  // --- SUPER HUB MINECRAFT: CRASH REPORTS ---
  async listCrashReports(): Promise<MinecraftCrashReportItem[]> {
    const config = await this.requireConfig();
    const crashDir = this.resolveInside(config.serverDir, 'crash-reports');
    if (!fs.existsSync(crashDir)) return [];

    const entries = await fsp.readdir(crashDir, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile() && SAFE_CRASH_FILE_RE.test(e.name))
      .map((e) => e.name);

    const items: MinecraftCrashReportItem[] = [];
    for (const fileName of files) {
      const fullPath = this.resolveInside(crashDir, fileName);
      const st = await fsp.stat(fullPath).catch(() => null);
      if (!st) continue;
      let headContent = '';
      try {
        const fd = await fsp.open(fullPath, 'r');
        try {
          const buf = Buffer.alloc(Math.min(st.size, 32 * 1024));
          const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
          headContent = buf.subarray(0, bytesRead).toString('utf8');
        } finally {
          await fd.close();
        }
      } catch {
        // noop
      }
      const analysis = analyzeCrashReport(headContent);
      items.push({
        fileName,
        sizeBytes: st.size,
        createdAt: st.mtime.toISOString(),
        summary: analysis.summary,
        suspectedMods: analysis.suspectedMods,
      });
    }

    return items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 50);
  }

  async readCrashReport(rawFileName: string): Promise<MinecraftCrashReportDetail> {
    if (!SAFE_CRASH_FILE_RE.test(rawFileName)) {
      throw new ValidationError('Nome de arquivo de crash report inválido.');
    }
    const config = await this.requireConfig();
    const crashDir = this.resolveInside(config.serverDir, 'crash-reports');
    const fullPath = this.resolveInside(crashDir, rawFileName);
    if (!fs.existsSync(fullPath)) {
      throw new NotFoundError(`Crash report não encontrado: ${rawFileName}`);
    }
    const st = await fsp.stat(fullPath);
    const maxBytes = 256 * 1024;
    const truncated = st.size > maxBytes;
    const fd = await fsp.open(fullPath, 'r');
    let content = '';
    try {
      const buf = Buffer.alloc(Math.min(st.size, maxBytes));
      const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
      content = buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await fd.close();
    }
    const analysis = analyzeCrashReport(content);
    return {
      fileName: rawFileName,
      sizeBytes: st.size,
      createdAt: st.mtime.toISOString(),
      summary: analysis.summary,
      suspectedMods: analysis.suspectedMods,
      content,
      truncated,
    };
  }

  // --- SUPER HUB MINECRAFT: MUNDOS & DATAPACKS ---
  private async getDirSizeBytes(dirPath: string): Promise<number> {
    try {
      const du = await this.runner.run('du', ['-sb', '--', dirPath], {
        timeoutMs: 15_000,
        allowNonZeroExit: true,
      });
      const firstToken = du.stdout.trim().split(/\s+/)[0];
      const parsed = firstToken ? Number.parseInt(firstToken, 10) : Number.NaN;
      if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    } catch {
      // fallback
    }
    return 0;
  }

  async listWorlds(): Promise<MinecraftWorldInfo[]> {
    const config = await this.requireConfig();
    if (!fs.existsSync(config.serverDir)) return [];

    let activeLevel = 'world';
    try {
      const propPath = this.resolveInside(config.serverDir, 'server.properties');
      if (fs.existsSync(propPath)) {
        const entries = parsePropertiesFile(await fsp.readFile(propPath, 'utf8'));
        const configured = entries.find((e) => e.key === 'level-name')?.value.trim();
        if (configured && SAFE_WORLD_NAME_RE.test(configured)) activeLevel = configured;
      }
    } catch {
      // default "world"
    }

    const dirents = await fsp.readdir(config.serverDir, { withFileTypes: true });
    const dirNameSet = new Set(dirents.filter((d) => d.isDirectory()).map((d) => d.name));
    const worlds: MinecraftWorldInfo[] = [];

    for (const d of dirents) {
      if (!d.isDirectory() || !SAFE_WORLD_NAME_RE.test(d.name)) continue;
      // Paper/Spigot separam Nether/The End em <world>_nether e <world>_the_end — agrupa no mundo principal
      if (
        (d.name.endsWith('_nether') && dirNameSet.has(d.name.slice(0, -'_nether'.length))) ||
        (d.name.endsWith('_the_end') && dirNameSet.has(d.name.slice(0, -'_the_end'.length)))
      ) {
        continue;
      }
      const worldDir = this.resolveInside(config.serverDir, d.name);
      const hasLevelDat = fs.existsSync(path.join(worldDir, 'level.dat'));
      const isActiveLevel = d.name === activeLevel;
      if (!hasLevelDat && !isActiveLevel) continue;

      const netherSplit = path.join(config.serverDir, `${d.name}_nether`);
      const endSplit = path.join(config.serverDir, `${d.name}_the_end`);
      const [st, baseSize, netherSize, endSize] = await Promise.all([
        fsp.stat(worldDir),
        this.getDirSizeBytes(worldDir),
        fs.existsSync(netherSplit) ? this.getDirSizeBytes(netherSplit) : Promise.resolve(0),
        fs.existsSync(endSplit) ? this.getDirSizeBytes(endSplit) : Promise.resolve(0),
      ]);
      const sizeBytes = baseSize + netherSize + endSize;

      const dimensions: string[] = ['Overworld'];
      if (
        fs.existsSync(path.join(worldDir, 'DIM-1')) ||
        fs.existsSync(path.join(config.serverDir, `${d.name}_nether`))
      ) {
        dimensions.push('Nether (DIM-1)');
      }
      if (
        fs.existsSync(path.join(worldDir, 'DIM1')) ||
        fs.existsSync(path.join(config.serverDir, `${d.name}_the_end`))
      ) {
        dimensions.push('The End (DIM1)');
      }

      const datapacks: MinecraftDatapackItem[] = [];
      const scanDatapacks = async (subDir: string, enabled: boolean) => {
        const dpDir = path.join(worldDir, subDir);
        if (!fs.existsSync(dpDir)) return;
        const dpEntries = await fsp.readdir(dpDir, { withFileTypes: true }).catch(() => []);
        for (const dp of dpEntries) {
          if (dp.name.startsWith('.')) continue;
          const dpPath = path.join(dpDir, dp.name);
          const dpStat = await fsp.stat(dpPath).catch(() => null);
          if (!dpStat) continue;
          if (dp.isFile() && dp.name.toLowerCase().endsWith('.zip')) {
            datapacks.push({
              fileName: dp.name,
              enabled,
              sizeBytes: dpStat.size,
              isDirectory: false,
            });
          } else if (dp.isDirectory()) {
            datapacks.push({
              fileName: dp.name,
              enabled,
              sizeBytes: 0,
              isDirectory: true,
            });
          }
        }
      };

      await Promise.all([scanDatapacks('datapacks', true), scanDatapacks('datapacks-disabled', false)]);

      worlds.push({
        name: d.name,
        isActiveLevel,
        sizeBytes,
        modifiedAt: st.mtime.toISOString(),
        hasLevelDat,
        dimensions,
        datapacks: datapacks.sort((a, b) => a.fileName.localeCompare(b.fileName)),
      });
    }

    return worlds.sort((a, b) => Number(b.isActiveLevel) - Number(a.isActiveLevel) || a.name.localeCompare(b.name));
  }

  async toggleDatapack(worldName: string, fileName: string, enable: boolean): Promise<{ ok: boolean }> {
    if (!SAFE_WORLD_NAME_RE.test(worldName)) {
      throw new ValidationError('Nome de mundo inválido.');
    }
    if (!SAFE_DATAPACK_NAME_RE.test(fileName)) {
      throw new ValidationError('Apenas datapacks compactados (.zip) podem ser alternados.');
    }
    const config = await this.requireConfig();
    const worldDir = this.resolveInside(config.serverDir, worldName);
    const enabledDir = this.resolveInside(worldDir, 'datapacks');
    const disabledDir = this.resolveInside(worldDir, 'datapacks-disabled');
    const from = path.join(enable ? disabledDir : enabledDir, fileName);
    const to = path.join(enable ? enabledDir : disabledDir, fileName);
    if (!fs.existsSync(from)) {
      throw new NotFoundError(`Datapack não encontrado: ${fileName}`);
    }
    await this.renameServerFileSafe(from, to);
    return { ok: true };
  }

  async uploadDatapackStream(
    worldName: string,
    rawFileName: string,
    stream: Readable & { truncated?: boolean },
  ): Promise<MinecraftDatapackItem> {
    let tmpPath: string | null = null;
    try {
      if (!SAFE_WORLD_NAME_RE.test(worldName)) {
        throw new ValidationError('Nome de mundo inválido.');
      }
      const safeName = path.basename(rawFileName.trim());
      if (!SAFE_DATAPACK_NAME_RE.test(safeName)) {
        throw new ValidationError('Envie um datapack válido com extensão .zip.');
      }
      const config = await this.requireConfig();
      const worldDir = this.resolveInside(config.serverDir, worldName);
      if (!fs.existsSync(worldDir)) {
        throw new NotFoundError(`Mundo "${worldName}" não encontrado no servidor.`);
      }
      const dpDir = this.resolveInside(worldDir, 'datapacks');
      const targetPath = this.resolveInside(dpDir, safeName);
      tmpPath = path.join(os.tmpdir(), `vmc-dp-${crypto.randomBytes(6).toString('hex')}.zip`);

      await pipeline(stream, fs.createWriteStream(tmpPath, { flags: 'w' }));
      if (stream.truncated) {
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Datapack excede o limite de upload.');
      }
      const fd = await fsp.open(tmpPath, 'r');
      try {
        const header = Buffer.alloc(4);
        await fd.read(header, 0, 4, 0);
        if (!header.equals(ZIP_MAGIC_BYTES)) {
          throw new ValidationError('Arquivo enviado não é um .zip válido.');
        }
      } finally {
        await fd.close();
      }
      await this.renameServerFileSafe(tmpPath, targetPath);
      tmpPath = null;
      const st = await fsp.stat(targetPath);
      return {
        fileName: safeName,
        enabled: true,
        sizeBytes: st.size,
        isDirectory: false,
      };
    } catch (err) {
      if (tmpPath) await fsp.unlink(tmpPath).catch(() => undefined);
      stream.resume();
      throw err;
    }
  }

  // --- SUPER HUB MINECRAFT: JVM & AIKAR FLAGS ---
  async getJvmConfig(): Promise<MinecraftJvmConfig> {
    const config = await this.requireConfig();
    const jvmPath = this.resolveInside(config.serverDir, 'user_jvm_args.txt');
    const exists = fs.existsSync(jvmPath);
    const rawArgs = exists ? await fsp.readFile(jvmPath, 'utf8') : '';
    const parsed = parseJvmArgs(rawArgs);
    const hostRamMb = Math.max(1024, Math.round(os.totalmem() / (1024 * 1024)));

    // Inspeciona variável MEMORY / MAX_MEMORY do container K8s (se itzg/minecraft-server)
    let k8sMemoryEnv: string | null = null;
    if (this.k8sProvider.isAvailable()) {
      try {
        const { apps } = this.k8sProvider.requireClients();
        const wl =
          config.workloadKind === 'deployment'
            ? await apps.readNamespacedDeployment({
                namespace: config.namespace,
                name: config.workloadName,
              })
            : await apps.readNamespacedStatefulSet({
                namespace: config.namespace,
                name: config.workloadName,
              });
        const container = wl.spec?.template?.spec?.containers?.find(
          (c) => c.name === config.containerName,
        );
        const memEnv = container?.env?.find((e) => e.name === 'MEMORY' || e.name === 'MAX_MEMORY');
        if (memEnv?.value) k8sMemoryEnv = memEnv.value;
      } catch {
        // noop
      }
    }

    return {
      fileName: 'user_jvm_args.txt',
      exists,
      xmsMb: parsed.xmsMb,
      xmxMb: parsed.xmxMb,
      preset: parsed.preset,
      rawArgs,
      hostRamMb,
      k8sMemoryEnv,
    };
  }

  async updateJvmConfig(rawArgs: string): Promise<MinecraftJvmConfig> {
    if (rawArgs.includes('\0')) {
      throw new ValidationError('Argumentos JVM contêm caracteres inválidos.');
    }
    const lines = rawArgs.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      // Permite flags JVM padrão (-X..., -XX:..., -D..., -Xlog:gc*:file=..., --add-opens java.base/java.lang=ALL-UNNAMED)
      const tokens = line.split(/\s+/);
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]!;
        const prev = i > 0 ? tokens[i - 1]! : '';
        const isModuleArg =
          (prev === '--add-opens' || prev === '--add-exports' || prev === '--add-modules') &&
          /^[A-Za-z0-9_./=,-]{1,140}$/.test(token);
        if (!isModuleArg && !/^-[A-Za-z0-9_.:+=/*,-]{1,140}$/.test(token)) {
          throw new ValidationError(
            `Flag JVM não permitida ou malformada: "${token.slice(0, 40)}". Use apenas opções JVM válidas.`,
          );
        }
      }
    }
    const config = await this.requireConfig();
    const jvmPath = this.resolveInside(config.serverDir, 'user_jvm_args.txt');
    const normalized = `${rawArgs.replace(/\r\n/g, '\n').trimEnd()}\n`;
    await this.writeServerFileSafe(jvmPath, normalized);
    return this.getJvmConfig();
  }
}
