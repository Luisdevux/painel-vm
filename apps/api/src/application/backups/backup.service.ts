import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type {
  BackupPolicy,
  BackupRun,
  BackupS3ConfigInput,
  BackupS3ConfigPublic,
  BackupsOverview,
  RemoteBackupObject,
  UpsertBackupPolicyBody,
} from '@vmcontrol/shared';
import { ForbiddenError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeVerboseArchiveListing } from '../../domain/policies/file-archive-policy.js';
import { PathPolicy } from '../../domain/policies/path-policy.js';
import { assertSafeHealthCheckUrl } from '../../domain/policies/url-policy.js';
import { BackupRunModel } from '../../infrastructure/database/models/backup-run.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';
import { maskSecretValue } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import {
  S3SigV4Client,
  decryptBackupBufferAsync,
  encryptBackupBufferAsync,
  isEncryptedBackupBuffer,
} from '../../infrastructure/storage/s3-sigv4.client.js';
import type { K8sClusterService } from '../k8s/k8s-cluster.service.js';

const gzipAsync = promisify(zlib.gzip);

interface StoredS3Config {
  enabled: boolean;
  provider: BackupS3ConfigInput['provider'];
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  encryptionPassphrase: string;
}

const VAULT_S3_KEY = 'backups:s3';
const VAULT_POLICIES_KEY = 'backups:policies';

const DEFAULT_POLICIES: BackupPolicy[] = [
  {
    id: 'k3s-datastore',
    name: 'Cluster K3s Datastore (SQLite)',
    sourceType: 'k3s-sqlite',
    sourcePath: '',
    schedule: 'daily',
    hourUtc: 3,
    retentionCount: 7,
    encrypt: false,
    enabled: false,
    lastRunAt: null,
    lastStatus: 'never',
    lastError: null,
  },
];

export interface MinecraftBackupBridge {
  getResolvedBackupSource: () => Promise<{ serverDir: string; worldDirs: string[] } | null>;
  executeRcon: (command: string) => Promise<unknown>;
  withBackupLock?: <T>(fn: () => Promise<T>) => Promise<T>;
}

const MAX_IN_MEMORY_BACKUP_BYTES = 384 * 1024 * 1024; // 384 MiB (evita OOM com MemoryMax=1G)

export class BackupService {
  private memoryRuns: BackupRun[] = [];
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private schedulerTicking = false;
  private runningPolicies = new Set<string>();
  private policyWriteChain: Promise<unknown> = Promise.resolve();

  private withPolicyLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.policyWriteChain.then(fn, fn);
    this.policyWriteChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  constructor(
    private readonly vault: EncryptedSettingsService,
    private readonly mongo: MongoManager,
    private readonly runner: CommandRunner,
    private readonly k8sCluster: K8sClusterService,
    private readonly aplicacoesRoot: string,
    private readonly repoRoot: string,
    private readonly minecraftBridge?: MinecraftBackupBridge,
  ) {}

  start(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      void this.tickScheduler().catch(() => undefined);
    }, 5 * 60_000);
    this.schedulerTimer.unref?.();
  }

  stop(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private async getStoredS3(): Promise<StoredS3Config | null> {
    return this.vault.getSecret<StoredS3Config | null>(VAULT_S3_KEY, null);
  }

  private toPublicS3(cfg: StoredS3Config | null): BackupS3ConfigPublic {
    if (!cfg) {
      return {
        configured: false,
        enabled: false,
        provider: 'r2',
        endpoint: '',
        region: 'auto',
        bucket: '',
        prefix: 'vmcontrol-backups',
        accessKeyIdPreview: '',
        hasSecretKey: false,
        forcePathStyle: true,
        hasEncryptionPassphrase: false,
      };
    }
    return {
      configured: Boolean(cfg.endpoint && cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey),
      enabled: cfg.enabled,
      provider: cfg.provider,
      endpoint: cfg.endpoint,
      region: cfg.region,
      bucket: cfg.bucket,
      prefix: cfg.prefix,
      accessKeyIdPreview: maskSecretValue(cfg.accessKeyId, 4, 4),
      hasSecretKey: Boolean(cfg.secretAccessKey),
      forcePathStyle: cfg.forcePathStyle,
      hasEncryptionPassphrase: Boolean(cfg.encryptionPassphrase),
    };
  }

  private async requireS3Client(): Promise<{ client: S3SigV4Client; cfg: StoredS3Config }> {
    const cfg = await this.getStoredS3();
    if (!cfg || !cfg.endpoint || !cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey) {
      throw new ValidationError(
        'Configure primeiro as credenciais S3 / Cloudflare R2 na aba Configuração S3.',
      );
    }
    return {
      cfg,
      client: new S3SigV4Client({
        endpoint: cfg.endpoint,
        region: cfg.region,
        bucket: cfg.bucket,
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
        forcePathStyle: cfg.forcePathStyle,
      }),
    };
  }

  private async getPolicies(): Promise<BackupPolicy[]> {
    const stored = await this.vault.getSecret<BackupPolicy[] | null>(VAULT_POLICIES_KEY, null);
    return Array.isArray(stored) ? stored : DEFAULT_POLICIES;
  }

  private async savePolicies(policies: BackupPolicy[]): Promise<void> {
    await this.vault.setSecret(VAULT_POLICIES_KEY, policies);
  }

  async getOverview(): Promise<BackupsOverview> {
    const [cfg, policies, runs] = await Promise.all([
      this.getStoredS3(),
      this.getPolicies(),
      this.listRuns(30),
    ]);
    return {
      s3: this.toPublicS3(cfg),
      policies,
      runs,
      storageSource: this.mongo.isConnected() ? 'mongodb' : 'memory',
    };
  }

  async hasEncryptionPassphrase(): Promise<boolean> {
    const cfg = await this.getStoredS3();
    return Boolean(cfg?.encryptionPassphrase);
  }

  private assertObjectKeyInScope(objectKey: string, cfg: StoredS3Config): void {
    const normalized = objectKey.replace(/^\/+/, '');
    if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
      throw new ForbiddenError('Chave de objeto S3 inválida.');
    }
    const cleanPrefix = cfg.prefix.replace(/^\/+|\/+$/g, '');
    if (cleanPrefix && !normalized.startsWith(`${cleanPrefix}/`)) {
      throw new ForbiddenError(
        `Acesso negado: o objeto S3 precisa estar dentro do prefixo configurado ("${cleanPrefix}/").`,
      );
    }
  }

  async saveS3Config(input: BackupS3ConfigInput): Promise<BackupS3ConfigPublic> {
    assertSafeHealthCheckUrl(input.endpoint);
    const current = await this.getStoredS3();
    const accessKeyId = input.accessKeyId?.trim() || current?.accessKeyId || '';
    if (accessKeyId.length < 3) {
      throw new ValidationError('Access Key ID é obrigatório na configuração inicial (mín. 3 caracteres).');
    }
    const secretAccessKey = input.secretAccessKey?.trim() || current?.secretAccessKey || '';
    if (!secretAccessKey) {
      throw new ValidationError('Secret Access Key é obrigatória na configuração inicial.');
    }
    const encryptionPassphrase =
      input.encryptionPassphrase !== undefined
        ? input.encryptionPassphrase.trim()
        : (current?.encryptionPassphrase ?? '');

    if (encryptionPassphrase && encryptionPassphrase.length < 6) {
      throw new ValidationError('Senha de criptografia deve ter no mínimo 6 caracteres (ou ficar vazia).');
    }

    const next: StoredS3Config = {
      enabled: input.enabled,
      provider: input.provider,
      endpoint: input.endpoint.replace(/\/+$/, ''),
      region: input.region || 'auto',
      bucket: input.bucket,
      prefix: input.prefix.replace(/^\/+|\/+$/g, '') || 'vmcontrol-backups',
      accessKeyId,
      secretAccessKey,
      forcePathStyle: input.forcePathStyle,
      encryptionPassphrase,
    };
    await this.vault.setSecret(VAULT_S3_KEY, next);
    return this.toPublicS3(next);
  }

  async testS3Connection(): Promise<{ ok: boolean; message: string; objectsFound: number }> {
    const { client, cfg } = await this.requireS3Client();
    await client.headBucket();
    const objs = await client.listObjects(cfg.prefix ? `${cfg.prefix}/` : undefined, 20);
    return {
      ok: true,
      message: `Conexão validada com bucket "${cfg.bucket}" (${cfg.provider.toUpperCase()}).`,
      objectsFound: objs.length,
    };
  }

  async upsertPolicy(body: UpsertBackupPolicyBody): Promise<BackupPolicy> {
    if (body.sourceType === 'directory') {
      if (!body.sourcePath.trim()) {
        throw new ValidationError('Informe o caminho relativo em /aplicacoes para políticas do tipo diretório.');
      }
      PathPolicy.resolveSafePath({
        baseDir: this.aplicacoesRoot,
        requestedPath: body.sourcePath,
        rootMode: false,
        sudoActive: false,
      });
    }

    return this.withPolicyLock(async () => {
      const policies = await this.getPolicies();
      const id = body.id?.trim() || `pol-${crypto.randomBytes(4).toString('hex')}`;
      const existingIdx = policies.findIndex((p) => p.id === id);
      const prev = existingIdx >= 0 ? policies[existingIdx]! : null;

      const item: BackupPolicy = {
        id,
        name: body.name,
        sourceType: body.sourceType,
        sourcePath: body.sourceType === 'directory' ? body.sourcePath : '',
        schedule: body.schedule,
        hourUtc: body.hourUtc,
        retentionCount: body.retentionCount,
        encrypt: body.encrypt,
        enabled: body.enabled,
        lastRunAt: prev?.lastRunAt ?? null,
        lastStatus: prev?.lastStatus ?? 'never',
        lastError: prev?.lastError ?? null,
      };

      const next =
        existingIdx >= 0
          ? policies.map((p, i) => (i === existingIdx ? item : p))
          : [...policies, item];
      await this.savePolicies(next);
      return item;
    });
  }

  async deletePolicy(id: string): Promise<void> {
    return this.withPolicyLock(async () => {
      const policies = await this.getPolicies();
      const next = policies.filter((p) => p.id !== id);
      if (next.length === policies.length) {
        throw new NotFoundError(`Política de backup "${id}" não encontrada.`);
      }
      await this.savePolicies(next);
    });
  }

  async listRemoteObjects(): Promise<RemoteBackupObject[]> {
    const cfg = await this.getStoredS3();
    if (!cfg || !cfg.endpoint || !cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey) {
      return [];
    }
    const { client } = await this.requireS3Client();
    const prefix = cfg.prefix ? `${cfg.prefix}/` : undefined;
    const raw = await client.listObjects(prefix, 200);
    return raw.map((o) => ({
      key: o.key,
      sizeBytes: o.sizeBytes,
      lastModified: o.lastModified,
      encrypted: o.key.endsWith('.enc'),
    }));
  }

  async uploadBufferToS3(opts: {
    subPrefix: string;
    fileName: string;
    buffer: Buffer;
    encrypt?: boolean;
    policyName?: string;
    sourceType?: string;
  }): Promise<{ objectKey: string; sizeBytes: number; encrypted: boolean }> {
    const { client, cfg } = await this.requireS3Client();
    let payload = opts.buffer;
    let encrypted = false;
    let finalName = opts.fileName;

    if (opts.encrypt) {
      if (!cfg.encryptionPassphrase) {
        throw new ValidationError(
          'Criptografia solicitada, mas nenhuma senha de criptografia foi configurada na aba S3.',
        );
      }
      payload = await encryptBackupBufferAsync(payload, cfg.encryptionPassphrase);
      encrypted = true;
      if (!finalName.endsWith('.enc')) finalName += '.enc';
    }

    const cleanSub = opts.subPrefix.replace(/^\/+|\/+$/g, '');
    const objectKey = [cfg.prefix, cleanSub, finalName].filter(Boolean).join('/');
    await client.putObject(objectKey, payload);

    if (opts.policyName) {
      const now = new Date();
      await this.recordRun({
        id: `run-${crypto.randomBytes(5).toString('hex')}`,
        policyId: cleanSub || 'manual',
        policyName: opts.policyName,
        sourceType: opts.sourceType ?? 'database',
        status: 'success',
        startedAt: now.toISOString(),
        finishedAt: now.toISOString(),
        sizeBytes: payload.byteLength,
        objectKey,
        encrypted,
        message: 'Enviado com sucesso ao Object Storage S3/R2.',
      });
    }

    return { objectKey, sizeBytes: payload.byteLength, encrypted };
  }

  async runPolicy(policyId: string): Promise<BackupRun> {
    if (this.runningPolicies.has(policyId)) {
      throw new ValidationError('Esta política de backup já está em execução.');
    }
    // Marca em execução antes de qualquer await para impedir race condition de cliques paralelos
    this.runningPolicies.add(policyId);
    const tmpFiles: string[] = [];
    let run: BackupRun | null = null;
    try {
      const policies = await this.getPolicies();
      const policy = policies.find((p) => p.id === policyId);
      if (!policy) {
        throw new NotFoundError(`Política de backup "${policyId}" não encontrada.`);
      }

      const { client, cfg } = await this.requireS3Client();
      const runId = `run-${crypto.randomBytes(5).toString('hex')}`;
      const startedAt = new Date().toISOString();

      run = {
        id: runId,
        policyId: policy.id,
        policyName: policy.name,
        sourceType: policy.sourceType,
        status: 'running',
        startedAt,
        finishedAt: null,
        sizeBytes: 0,
        objectKey: null,
        encrypted: policy.encrypt,
        message: 'Empacotando artefato...',
      };
      await this.recordRun(run);

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      let rawBuffer: Buffer;
      let ext: string;

      if (policy.sourceType === 'k3s-sqlite') {
        const dbFile = await this.k8sCluster.createK3sDbBackupFile(this.repoRoot);
        tmpFiles.push(dbFile.filePath);
        const dbBytes = await fsp.readFile(dbFile.filePath);
        rawBuffer = (await gzipAsync(dbBytes, { level: 6 })) as Buffer;
        ext = 'db.gz';
      } else if (policy.sourceType === 'minecraft-world') {
        const runMcBackup = async (): Promise<Buffer> => {
          const mcSource = (await this.minecraftBridge?.getResolvedBackupSource()) ?? null;
          const targetDir = mcSource?.serverDir ?? path.join(this.aplicacoesRoot, 'minecraft');
          if (!fs.existsSync(targetDir)) {
            throw new NotFoundError(`Diretório do servidor Minecraft não encontrado: ${targetDir}`);
          }
          const tarOut = path.join(os.tmpdir(), `vmc-bkp-${runId}.tar.gz`);
          tmpFiles.push(tarOut);

          const usedRcon = Boolean(this.minecraftBridge);
          if (usedRcon) {
            await this.minecraftBridge!.executeRcon('save-off').catch(() => undefined);
            await this.minecraftBridge!.executeRcon('save-all flush').catch(() => undefined);
            await new Promise((r) => setTimeout(r, 1500));
          }
          try {
            const tarArgs =
              mcSource && mcSource.worldDirs.length > 0
                ? ['-czf', tarOut, '-C', targetDir, '--', ...mcSource.worldDirs]
                : ['-czf', tarOut, '--exclude=./backups', '-C', targetDir, '.'];
            const tarRes = await this.runner.run('tar', tarArgs, {
              timeoutMs: 300_000,
              allowNonZeroExit: true,
            });
            if ((tarRes.exitCode ?? 0) >= 2 || !fs.existsSync(tarOut)) {
              throw new ValidationError(
                `Falha ao compactar mundo Minecraft (tar exit ${tarRes.exitCode ?? 'unknown'}).`,
              );
            }
          } finally {
            if (usedRcon) {
              await this.minecraftBridge!.executeRcon('save-on').catch(() => undefined);
            }
          }
          const st = await fsp.stat(tarOut);
          if (st.size > MAX_IN_MEMORY_BACKUP_BYTES) {
            throw new ValidationError(
              `Arquivo compactado (${Math.round(st.size / (1024 * 1024))} MiB) excede o limite seguro de upload em memória (${Math.round(MAX_IN_MEMORY_BACKUP_BYTES / (1024 * 1024))} MiB). Use o backup local no Hub Minecraft.`,
            );
          }
          return fsp.readFile(tarOut);
        };

        rawBuffer = this.minecraftBridge?.withBackupLock
          ? await this.minecraftBridge.withBackupLock(runMcBackup)
          : await runMcBackup();
        ext = 'tar.gz';
      } else {
        const targetDir = PathPolicy.resolveSafePath({
          baseDir: this.aplicacoesRoot,
          requestedPath: policy.sourcePath,
          rootMode: false,
          sudoActive: false,
        });

        if (!fs.existsSync(targetDir)) {
          throw new NotFoundError(`Diretório de origem não encontrado: ${targetDir}`);
        }
        const tarOut = path.join(os.tmpdir(), `vmc-bkp-${runId}.tar.gz`);
        tmpFiles.push(tarOut);
        const tarRes = await this.runner.run('tar', ['-czf', tarOut, '-C', targetDir, '.'], {
          timeoutMs: 300_000,
          allowNonZeroExit: true,
        });
        if ((tarRes.exitCode ?? 0) >= 2 || !fs.existsSync(tarOut)) {
          throw new ValidationError(
            `Falha ao compactar diretório de origem (tar exit ${tarRes.exitCode ?? 'unknown'}).`,
          );
        }
        const st = await fsp.stat(tarOut);
        if (st.size > MAX_IN_MEMORY_BACKUP_BYTES) {
          throw new ValidationError(
            `Arquivo compactado (${Math.round(st.size / (1024 * 1024))} MiB) excede o limite seguro de upload (${Math.round(MAX_IN_MEMORY_BACKUP_BYTES / (1024 * 1024))} MiB).`,
          );
        }
        rawBuffer = await fsp.readFile(tarOut);
        ext = 'tar.gz';
      }

      const safePolicySlug = policy.id.replace(/[^a-zA-Z0-9_-]/g, '-');
      const fileName = `${safePolicySlug}-${stamp}.${ext}`;
      const uploaded = await this.uploadBufferToS3({
        subPrefix: safePolicySlug,
        fileName,
        buffer: rawBuffer,
        encrypt: policy.encrypt,
      });

      // Aplica política de retenção no bucket para este prefixo (com paginação S3 até 1000 objetos)
      const retentionPrefix = [cfg.prefix, safePolicySlug].filter(Boolean).join('/') + '/';
      const existing = await client.listObjects(retentionPrefix, 1000);
      if (existing.length > policy.retentionCount) {
        const toDelete = existing.slice(policy.retentionCount);
        for (const obj of toDelete) {
          await client.deleteObject(obj.key).catch(() => undefined);
        }
      }

      const finishedAt = new Date().toISOString();
      const successRun: BackupRun = {
        ...run,
        status: 'success',
        finishedAt,
        sizeBytes: uploaded.sizeBytes,
        objectKey: uploaded.objectKey,
        encrypted: uploaded.encrypted,
        message: `Backup concluído (${existing.length > policy.retentionCount ? `retenção aplicada: ${existing.length - policy.retentionCount} antigo(s) removido(s)` : 'enviado com sucesso'}).`,
      };
      await this.recordRun(successRun);
      await this.updatePolicyStatus(policy.id, 'success', finishedAt, null);
      return successRun;
    } catch (err) {
      if (run) {
        const msg = err instanceof Error ? err.message : 'Falha desconhecida no backup.';
        const finishedAt = new Date().toISOString();
        const failedRun: BackupRun = {
          ...run,
          status: 'error',
          finishedAt,
          message: msg,
        };
        await this.recordRun(failedRun);
        await this.updatePolicyStatus(run.policyId, 'error', finishedAt, msg);
      }
      throw err;
    } finally {
      this.runningPolicies.delete(policyId);
      for (const f of tmpFiles) {
        await fsp.unlink(f).catch(() => undefined);
      }
    }
  }

  async downloadRemoteObject(objectKey: string): Promise<{ buffer: Buffer; fileName: string }> {
    const { client, cfg } = await this.requireS3Client();
    this.assertObjectKeyInScope(objectKey, cfg);
    const raw = await client.getObject(objectKey);
    let fileName = path.basename(objectKey) || 'backup.bin';
    if (isEncryptedBackupBuffer(raw)) {
      if (!cfg.encryptionPassphrase) {
        throw new ValidationError(
          'Este backup está criptografado (AES-256-GCM). Informe a senha na Configuração S3 para baixar/restaurar.',
        );
      }
      const decrypted = await decryptBackupBufferAsync(raw, cfg.encryptionPassphrase);
      fileName = fileName.replace(/\.enc$/, '');
      return { buffer: decrypted, fileName };
    }
    return { buffer: raw, fileName };
  }

  async deleteRemoteObject(objectKey: string): Promise<void> {
    const { client, cfg } = await this.requireS3Client();
    this.assertObjectKeyInScope(objectKey, cfg);
    await client.deleteObject(objectKey);
  }

  async restoreRemoteArchive(
    objectKey: string,
    targetRelativeDir: string,
  ): Promise<{ restoredTo: string; sizeBytes: number }> {
    const lowerKey = objectKey.toLowerCase().replace(/\.enc$/, '');
    if (!lowerKey.endsWith('.tar.gz') && !lowerKey.endsWith('.tgz')) {
      throw new ValidationError(
        'Restauração 1-clique em diretório aceita apenas arquivos .tar.gz / .tgz. Para backups SQLite K3s ou dumps de banco, faça o download ou restaure pela tela Bancos de Dados.',
      );
    }

    const targetDir = PathPolicy.resolveSafePath({
      baseDir: this.aplicacoesRoot,
      requestedPath: targetRelativeDir,
      rootMode: false,
      sudoActive: false,
      allowMissingLeaf: true,
    });

    const { buffer } = await this.downloadRemoteObject(objectKey);
    const tmpArchive = path.join(os.tmpdir(), `vmc-restore-${crypto.randomBytes(5).toString('hex')}.tar.gz`);
    try {
      await fsp.writeFile(tmpArchive, buffer);
      // OWASP A01 / Zip-Slip: valida todas as entradas antes de extrair
      const listRes = await this.runner.run('tar', ['-tzvf', tmpArchive], { timeoutMs: 30_000 });
      assertSafeVerboseArchiveListing(listRes.stdout, 'tar');

      await fsp.mkdir(targetDir, { recursive: true });
      await this.runner.run(
        'tar',
        ['--no-same-owner', '--no-same-permissions', '-xzf', tmpArchive, '-C', targetDir],
        { timeoutMs: 180_000 },
      );
      return { restoredTo: targetDir, sizeBytes: buffer.byteLength };
    } finally {
      await fsp.unlink(tmpArchive).catch(() => undefined);
    }
  }

  private async tickScheduler(): Promise<void> {
    if (this.schedulerTicking) return;
    this.schedulerTicking = true;
    try {
      const cfg = await this.getStoredS3();
      if (!cfg || !cfg.enabled) return;
      const policies = await this.getPolicies();
      const now = new Date();

      for (const p of policies) {
        if (!p.enabled || p.schedule === 'manual') continue;
        if (this.runningPolicies.has(p.id)) continue;

        const lastMs = p.lastRunAt ? Date.parse(p.lastRunAt) : 0;
        const elapsedHours = lastMs > 0 ? (now.getTime() - lastMs) / (1000 * 60 * 60) : Infinity;

        let due = false;
        if (p.schedule === 'every6h') {
          due = elapsedHours >= 6;
        } else if (p.schedule === 'daily') {
          due = now.getUTCHours() === p.hourUtc && elapsedHours >= 20;
        } else if (p.schedule === 'weekly') {
          due = now.getUTCDay() === 0 && now.getUTCHours() === p.hourUtc && elapsedHours >= 144;
        }

        if (due) {
          await this.runPolicy(p.id).catch(() => undefined);
        }
      }
    } finally {
      this.schedulerTicking = false;
    }
  }

  private async updatePolicyStatus(
    policyId: string,
    status: BackupPolicy['lastStatus'],
    lastRunAt: string,
    lastError: string | null,
  ): Promise<void> {
    await this.withPolicyLock(async () => {
      const policies = await this.getPolicies();
      const next = policies.map((p) =>
        p.id === policyId ? { ...p, lastStatus: status, lastRunAt, lastError } : p,
      );
      await this.savePolicies(next);
    });
  }

  private async recordRun(run: BackupRun): Promise<void> {
    this.memoryRuns = [run, ...this.memoryRuns.filter((r) => r.id !== run.id)].slice(0, 50);
    if (this.mongo.isConnected()) {
      try {
        await BackupRunModel.findOneAndUpdate(
          { runId: run.id },
          {
            $set: {
              runId: run.id,
              policyId: run.policyId,
              policyName: run.policyName,
              sourceType: run.sourceType,
              status: run.status,
              startedAt: new Date(run.startedAt),
              finishedAt: run.finishedAt ? new Date(run.finishedAt) : null,
              sizeBytes: run.sizeBytes,
              objectKey: run.objectKey,
              encrypted: run.encrypted,
              message: run.message,
            },
          },
          { upsert: true },
        );
      } catch {
        // Fallback em memória já atualizado
      }
    }
  }

  private async listRuns(limit = 30): Promise<BackupRun[]> {
    if (this.mongo.isConnected()) {
      try {
        const docs = await BackupRunModel.find().sort({ startedAt: -1 }).limit(limit).lean();
        return docs.map((d) => ({
          id: d.runId,
          policyId: d.policyId,
          policyName: d.policyName,
          sourceType: d.sourceType,
          status: d.status,
          startedAt: new Date(d.startedAt).toISOString(),
          finishedAt: d.finishedAt ? new Date(d.finishedAt).toISOString() : null,
          sizeBytes: d.sizeBytes,
          objectKey: d.objectKey,
          encrypted: d.encrypted,
          message: d.message,
        }));
      } catch {
        // Fallback memória em caso de falha na consulta Mongo
      }
    }
    return this.memoryRuns.slice(0, limit);
  }
}
