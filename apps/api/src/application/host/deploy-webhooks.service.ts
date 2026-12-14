import crypto from 'node:crypto';
import type {
  CreateDeployWebhookBody,
  CreateDeployWebhookResponse,
  DeployPostActionType,
  DeployWebhookProvider,
  DeployWebhookRun,
  DeployWebhooksOverview,
  DeployWebhookView,
  K8sWorkloadKind,
  RotateDeployWebhookSecretResponse,
  UpdateDeployWebhookBody,
} from '@vmcontrol/shared';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../domain/errors/app-error.js';
import { assertSafeSystemdUnit } from '../../domain/policies/host-validators.js';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import { maskSecretValue } from '../../infrastructure/security/crypto-vault.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { DockerComposeService } from '../docker/docker-compose.service.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';
import type { GitReposService } from './git-repos.service.js';
import type { SystemdService } from './systemd.service.js';

interface StoredDeployWebhook {
  id: string;
  name: string;
  repoName: string;
  provider: DeployWebhookProvider;
  branch: string;
  enabled: boolean;
  postActionType: DeployPostActionType;
  postActionTarget: string | null;
  secret: string;
  lastTriggeredAt: string | null;
  lastStatus: 'idle' | 'running' | 'success' | 'failed' | 'skipped';
  lastCommit: string | null;
  lastDurationMs: number | null;
  totalRuns: number;
  createdAt: string;
}

export interface DeployWebhooksDeps {
  vault: EncryptedSettingsService;
  gitRepos: GitReposService;
  systemd: SystemdService;
  k8sWorkloads: K8sWorkloadService;
  dockerCompose: DockerComposeService;
  audit: AuditService;
}

const VAULT_WEBHOOKS_KEY = 'deploy.webhooks.v1';
const VAULT_RUNS_KEY = 'deploy.webhookRuns.v1';
const MAX_WEBHOOKS = 25;
const MAX_RUNS = 50;
const MAX_OUTPUT_CHARS = 16_000;
const SAFE_STACK_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;

const PROTECTED_WEBHOOK_UNITS = new Set([
  'ssh.service',
  'sshd.service',
  'networking.service',
  'systemd-networkd.service',
  'ufw.service',
  'iptables.service',
  'vmcontrol.service',
]);

function sha256Equal(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function verifyWebhookSignature(params: {
  provider: DeployWebhookProvider;
  secret: string;
  rawBody: Buffer;
  headers: Record<string, string | string[] | undefined>;
}): boolean {
  const getHeader = (name: string): string | null => {
    const val = params.headers[name.toLowerCase()];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (Array.isArray(val) && val[0]?.trim()) return val[0].trim();
    return null;
  };

  if (params.provider === 'github') {
    const sig = getHeader('x-hub-signature-256');
    if (!sig || !sig.startsWith('sha256=')) return false;
    const providedHex = sig.slice('sha256='.length);
    if (!/^[0-9a-f]{64}$/i.test(providedHex)) return false;
    const expected = crypto.createHmac('sha256', params.secret).update(params.rawBody).digest();
    const provided = Buffer.from(providedHex, 'hex');
    return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
  }

  if (params.provider === 'gitlab') {
    const token = getHeader('x-gitlab-token');
    if (!token) return false;
    return sha256Equal(token, params.secret);
  }

  // generic: aceita X-Webhook-Signature-256 (HMAC) OU X-Webhook-Token
  const hmacSig = getHeader('x-webhook-signature-256') ?? getHeader('x-hub-signature-256');
  if (hmacSig && hmacSig.startsWith('sha256=')) {
    const providedHex = hmacSig.slice('sha256='.length);
    if (/^[0-9a-f]{64}$/i.test(providedHex)) {
      const expected = crypto.createHmac('sha256', params.secret).update(params.rawBody).digest();
      const provided = Buffer.from(providedHex, 'hex');
      return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
    }
    return false;
  }
  const plainToken = getHeader('x-webhook-token') ?? getHeader('x-gitlab-token');
  if (!plainToken) return false;
  return sha256Equal(plainToken, params.secret);
}

export function extractPushMetadata(
  provider: DeployWebhookProvider,
  payload: unknown,
  headers: Record<string, string | string[] | undefined>,
): {
  isPing: boolean;
  isNonPushEvent: boolean;
  isBranchDeleted: boolean;
  branch: string | null;
  commitHash: string | null;
  pusher: string | null;
} {
  const getHeader = (name: string): string => {
    const val = headers[name.toLowerCase()];
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val) && val[0]) return val[0].trim();
    return '';
  };

  const ghEvent = getHeader('x-github-event').toLowerCase();
  if (provider === 'github' && ghEvent === 'ping') {
    return { isPing: true, isNonPushEvent: false, isBranchDeleted: false, branch: null, commitHash: null, pusher: null };
  }
  if (provider === 'github' && ghEvent && ghEvent !== 'push') {
    return { isPing: false, isNonPushEvent: true, isBranchDeleted: false, branch: null, commitHash: null, pusher: null };
  }
  const glEvent = getHeader('x-gitlab-event').toLowerCase();
  if (provider === 'gitlab' && glEvent && glEvent !== 'push hook') {
    return { isPing: false, isNonPushEvent: true, isBranchDeleted: false, branch: null, commitHash: null, pusher: null };
  }

  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  let branch: string | null = null;
  const ref = typeof obj.ref === 'string' ? obj.ref.trim() : '';
  if (ref.startsWith('refs/heads/')) {
    branch = ref.slice('refs/heads/'.length);
  } else if (ref && !ref.includes('/')) {
    branch = ref;
  } else if (typeof obj.branch === 'string' && obj.branch.trim()) {
    branch = obj.branch.trim();
  }

  const afterRaw = typeof obj.after === 'string' ? obj.after.trim() : '';
  const isBranchDeleted = obj.deleted === true || (Boolean(afterRaw) && /^0+$/.test(afterRaw));

  const commitRaw =
    (typeof obj.after === 'string' && obj.after) ||
    (typeof obj.checkout_sha === 'string' && obj.checkout_sha) ||
    (typeof obj.commit === 'string' && obj.commit) ||
    null;
  const commitHash =
    commitRaw && !/^0+$/.test(commitRaw) ? commitRaw.trim().slice(0, 40) : null;

  const pusherObj =
    obj.pusher && typeof obj.pusher === 'object' ? (obj.pusher as Record<string, unknown>) : null;
  const pusher =
    (typeof pusherObj?.name === 'string' && pusherObj.name) ||
    (typeof obj.user_username === 'string' && obj.user_username) ||
    (typeof obj.user_name === 'string' && obj.user_name) ||
    (typeof obj.actor === 'string' && obj.actor) ||
    null;

  return { isPing: false, isNonPushEvent: false, isBranchDeleted, branch, commitHash, pusher };
}

export class DeployWebhooksService {
  private readonly runningIds = new Set<string>();
  private vaultWriteChain: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: DeployWebhooksDeps) {}

  private withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.vaultWriteChain.then(fn, fn);
    this.vaultWriteChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async loadWebhooks(): Promise<StoredDeployWebhook[]> {
    return this.deps.vault.getSecret<StoredDeployWebhook[]>(VAULT_WEBHOOKS_KEY, []);
  }

  private async saveWebhooks(list: StoredDeployWebhook[]): Promise<void> {
    await this.deps.vault.setSecret(VAULT_WEBHOOKS_KEY, list);
  }

  private async loadRuns(): Promise<DeployWebhookRun[]> {
    return this.deps.vault.getSecret<DeployWebhookRun[]>(VAULT_RUNS_KEY, []);
  }

  private async appendRun(run: DeployWebhookRun): Promise<void> {
    await this.withVaultLock(async () => {
      const runs = await this.loadRuns();
      runs.unshift(run);
      if (runs.length > MAX_RUNS) {
        runs.length = MAX_RUNS;
      }
      await this.deps.vault.setSecret(VAULT_RUNS_KEY, runs);
    });
  }

  private toView(wh: StoredDeployWebhook): DeployWebhookView {
    return {
      id: wh.id,
      name: wh.name,
      repoName: wh.repoName,
      provider: wh.provider,
      branch: wh.branch,
      enabled: wh.enabled,
      postActionType: wh.postActionType,
      postActionTarget: wh.postActionTarget,
      secretPreview: maskSecretValue(wh.secret, 6, 4),
      webhookPath: `/api/webhooks/deploy/${wh.id}`,
      lastTriggeredAt: wh.lastTriggeredAt,
      lastStatus: this.runningIds.has(wh.id) ? 'running' : wh.lastStatus,
      lastCommit: wh.lastCommit,
      lastDurationMs: wh.lastDurationMs,
      totalRuns: wh.totalRuns,
      createdAt: wh.createdAt,
    };
  }

  private validatePostAction(
    type: DeployPostActionType,
    rawTarget?: string | null,
  ): string | null {
    const target = rawTarget?.trim() || null;
    if (type === 'none' || type === 'self_panel_update') {
      return null;
    }

    if (type === 'systemd_restart') {
      if (!target) {
        throw new ValidationError('Informe a unit systemd para reiniciar após o git pull.');
      }
      const unit = assertSafeSystemdUnit(target.endsWith('.service') ? target : `${target}.service`);
      if (PROTECTED_WEBHOOK_UNITS.has(unit.toLowerCase())) {
        throw new ValidationError(`Unit protegida não permitida em webhook: ${unit}`);
      }
      return unit;
    }

    if (type === 'k8s_rollout_restart') {
      if (!target) {
        throw new ValidationError('Informe o alvo K8s no formato namespace/deployment/nome.');
      }
      const parts = target.split('/').map((s) => s.trim());
      if (parts.length !== 3) {
        throw new ValidationError('Formato inválido. Use namespace/kind/nome (ex: app/deployment/api).');
      }
      const [ns, kindRaw, name] = parts as [string, string, string];
      assertValidK8sName(ns, 'namespace');
      assertValidK8sName(name, 'workload');
      if (ns === 'kube-system') {
        throw new ValidationError('Namespace kube-system não permitido em webhook.');
      }
      const kind = kindRaw.toLowerCase();
      if (kind !== 'deployment' && kind !== 'statefulset' && kind !== 'daemonset') {
        throw new ValidationError('Kind K8s deve ser deployment, statefulset ou daemonset.');
      }
      return `${ns}/${kind}/${name}`;
    }

    if (type === 'docker_compose_up') {
      if (!target || !SAFE_STACK_NAME_RE.test(target)) {
        throw new ValidationError('Nome da stack Docker Compose inválido.');
      }
      return target;
    }

    throw new ValidationError(`Ação pós-pull desconhecida: ${String(type)}`);
  }

  async getOverview(): Promise<DeployWebhooksOverview> {
    const [webhooks, runs] = await Promise.all([this.loadWebhooks(), this.loadRuns()]);
    return {
      webhooks: webhooks.map((w) => this.toView(w)),
      runs,
    };
  }

  async createWebhook(body: CreateDeployWebhookBody): Promise<CreateDeployWebhookResponse> {
    const list = await this.loadWebhooks();
    if (list.length >= MAX_WEBHOOKS) {
      throw new ValidationError(`Limite máximo de ${MAX_WEBHOOKS} webhooks de deploy atingido.`);
    }

    if (body.postActionType !== 'self_panel_update') {
      const repos = await this.deps.gitRepos.listRepos();
      const exists = repos.some((r) => r.name === body.repoName);
      if (!exists) {
        throw new ValidationError(
          `Repositório "${body.repoName}" não encontrado em /aplicacoes.`,
        );
      }
    }

    const postActionTarget = this.validatePostAction(body.postActionType, body.postActionTarget);
    const secret = crypto.randomBytes(32).toString('hex');
    const created: StoredDeployWebhook = {
      id: crypto.randomUUID(),
      name: body.name,
      repoName: body.postActionType === 'self_panel_update' ? '__self__' : body.repoName,
      provider: body.provider,
      branch: body.branch,
      enabled: body.enabled,
      postActionType: body.postActionType,
      postActionTarget,
      secret,
      lastTriggeredAt: null,
      lastStatus: 'idle',
      lastCommit: null,
      lastDurationMs: null,
      totalRuns: 0,
      createdAt: new Date().toISOString(),
    };

    list.push(created);
    await this.saveWebhooks(list);
    return { webhook: this.toView(created), secret };
  }

  async updateWebhook(id: string, body: UpdateDeployWebhookBody): Promise<DeployWebhookView> {
    return this.withVaultLock(async () => {
      const list = await this.loadWebhooks();
      const idx = list.findIndex((w) => w.id === id);
      if (idx === -1) throw new NotFoundError('Webhook de auto-deploy não encontrado.');
      const cur = list[idx]!;

      const nextAction = body.postActionType ?? cur.postActionType;
      if (cur.postActionType === 'self_panel_update' && nextAction !== 'self_panel_update' && cur.repoName === '__self__') {
        throw new ValidationError(
          'Não é possível converter um webhook de auto-update do painel para outro tipo sem recriá-lo vinculado a um repositório.',
        );
      }
      const nextTargetRaw =
        body.postActionTarget !== undefined ? body.postActionTarget : cur.postActionTarget;
      const nextTarget = this.validatePostAction(nextAction, nextTargetRaw);

      const updated: StoredDeployWebhook = {
        ...cur,
        name: body.name ?? cur.name,
        repoName: nextAction === 'self_panel_update' ? '__self__' : cur.repoName,
        branch: body.branch ?? cur.branch,
        enabled: body.enabled ?? cur.enabled,
        postActionType: nextAction,
        postActionTarget: nextTarget,
      };
      list[idx] = updated;
      await this.saveWebhooks(list);
      return this.toView(updated);
    });
  }

  async rotateSecret(id: string): Promise<RotateDeployWebhookSecretResponse> {
    return this.withVaultLock(async () => {
      const list = await this.loadWebhooks();
      const idx = list.findIndex((w) => w.id === id);
      if (idx === -1) throw new NotFoundError('Webhook de auto-deploy não encontrado.');
      const secret = crypto.randomBytes(32).toString('hex');
      list[idx] = { ...list[idx]!, secret };
      await this.saveWebhooks(list);
      return { webhook: this.toView(list[idx]!), secret };
    });
  }

  async deleteWebhook(id: string): Promise<void> {
    return this.withVaultLock(async () => {
      const list = await this.loadWebhooks();
      const next = list.filter((w) => w.id !== id);
      if (next.length === list.length) {
        throw new NotFoundError('Webhook de auto-deploy não encontrado.');
      }
      await this.saveWebhooks(next);
    });
  }

  async triggerManual(id: string, actorEmail: string, ip?: string): Promise<DeployWebhookRun> {
    const list = await this.loadWebhooks();
    const wh = list.find((w) => w.id === id);
    if (!wh) throw new NotFoundError('Webhook de auto-deploy não encontrado.');

    return this.executeWebhookRun(wh, {
      trigger: 'manual',
      branch: wh.branch,
      commitHash: null,
      pusher: actorEmail,
      actorEmail,
      ip,
    });
  }

  async handleIncomingWebhook(params: {
    id: string;
    rawBody: Buffer;
    payload: unknown;
    headers: Record<string, string | string[] | undefined>;
    ip?: string;
  }): Promise<{
    accepted: boolean;
    pong?: boolean;
    status: 'ok' | 'skipped' | 'busy' | 'failed';
    message: string;
    run?: DeployWebhookRun;
  }> {
    const list = await this.loadWebhooks();
    const wh = list.find((w) => w.id === params.id);
    if (!wh) {
      // Resposta genérica para evitar enumeração de IDs
      throw new UnauthorizedError('Assinatura ou webhook inválido.');
    }

    const validSig = verifyWebhookSignature({
      provider: wh.provider,
      secret: wh.secret,
      rawBody: params.rawBody,
      headers: params.headers,
    });
    if (!validSig) {
      await this.deps.audit
        .record({
          actorEmail: `webhook:${wh.provider}`,
          action: 'host.git.webhook.rejected',
          resource: 'git-webhook',
          target: wh.name,
          elevated: false,
          status: 'denied',
          ip: params.ip ?? 'unknown',
        })
        .catch(() => undefined);
      throw new UnauthorizedError('Assinatura HMAC/token do webhook inválida.');
    }

    if (!wh.enabled) {
      throw new ForbiddenError('Este webhook de auto-deploy está desativado.');
    }

    const meta = extractPushMetadata(wh.provider, params.payload, params.headers);
    if (meta.isPing) {
      return {
        accepted: true,
        pong: true,
        status: 'ok',
        message: 'Ping recebido e assinatura verificada com sucesso.',
      };
    }

    if (meta.isNonPushEvent || meta.isBranchDeleted || (wh.provider !== 'generic' && !meta.branch)) {
      const reason = meta.isNonPushEvent
        ? 'Ignorado: evento recebido não é push de código.'
        : meta.isBranchDeleted
          ? `Ignorado: exclusão de branch "${meta.branch ?? ''}" não dispara deploy.`
          : 'Ignorado: push sem branch alvo (ex.: tag ou evento não relacionado).';
      return {
        accepted: false,
        status: 'skipped',
        message: reason,
      };
    }

    if (meta.branch && meta.branch !== wh.branch) {
      const skippedRun: DeployWebhookRun = {
        id: crypto.randomUUID(),
        webhookId: wh.id,
        webhookName: wh.name,
        trigger: 'webhook',
        provider: wh.provider,
        branch: meta.branch,
        commitHash: meta.commitHash,
        pusher: meta.pusher,
        status: 'skipped',
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: 0,
        output: `Ignorado: push na branch "${meta.branch}" (configurado apenas para "${wh.branch}").`,
      };
      await this.appendRun(skippedRun);
      return {
        accepted: false,
        status: 'skipped',
        message: skippedRun.output,
        run: skippedRun,
      };
    }

    if (this.runningIds.has(wh.id)) {
      return {
        accepted: false,
        status: 'busy',
        message: 'Já existe um deploy em andamento para este webhook.',
      };
    }

    const run = await this.executeWebhookRun(wh, {
      trigger: 'webhook',
      branch: meta.branch ?? wh.branch,
      commitHash: meta.commitHash,
      pusher: meta.pusher,
      actorEmail: `webhook:${wh.provider}`,
      ip: params.ip,
    });

    return {
      accepted: true,
      status: run.status === 'success' ? 'ok' : 'failed',
      message: run.status === 'success' ? 'Deploy executado com sucesso.' : 'Deploy falhou.',
      run,
    };
  }

  private async executeWebhookRun(
    wh: StoredDeployWebhook,
    ctx: {
      trigger: 'webhook' | 'manual';
      branch: string;
      commitHash: string | null;
      pusher: string | null;
      actorEmail: string;
      ip?: string;
    },
  ): Promise<DeployWebhookRun> {
    if (this.runningIds.has(wh.id)) {
      throw new ValidationError('Já existe um deploy em andamento para este webhook.');
    }

    this.runningIds.add(wh.id);
    const startedMs = performance.now();
    const startedAt = new Date().toISOString();
    const logLines: string[] = [];
    let status: 'success' | 'failed' = 'success';

    try {
      if (wh.postActionType === 'self_panel_update') {
        logLines.push('▶ Disparando auto-update do próprio painel (systemd-run)...');
        const res = await this.deps.gitRepos.triggerSelfUpdate();
        logLines.push(res.message);
      } else {
        logLines.push(`▶ git pull em ${wh.repoName} (branch ${ctx.branch})...`);
        const pullRes = await this.deps.gitRepos.pullRepo(wh.repoName, ctx.branch);
        logLines.push(pullRes.output || 'git pull concluído.');

        if (wh.postActionType === 'systemd_restart' && wh.postActionTarget) {
          logLines.push(`▶ Reiniciando serviço systemd ${wh.postActionTarget}...`);
          await this.deps.systemd.performAction(wh.postActionTarget, 'restart');
          logLines.push(`✔ Serviço ${wh.postActionTarget} reiniciado.`);
        } else if (wh.postActionType === 'k8s_rollout_restart' && wh.postActionTarget) {
          const [ns, kind, name] = wh.postActionTarget.split('/') as [
            string,
            K8sWorkloadKind,
            string,
          ];
          logLines.push(`▶ Disparando rollout restart em ${ns}/${kind}/${name}...`);
          await this.deps.k8sWorkloads.restartWorkload(kind, ns, name);
          logLines.push(`✔ Rollout restart disparado em ${ns}/${kind}/${name}.`);
        } else if (wh.postActionType === 'docker_compose_up' && wh.postActionTarget) {
          logLines.push(`▶ Executando docker compose up na stack ${wh.postActionTarget}...`);
          const upRes = await this.deps.dockerCompose.runAction(wh.postActionTarget, 'up');
          logLines.push(upRes.output || `✔ Stack ${wh.postActionTarget} atualizada.`);
        }
      }
    } catch (err) {
      status = 'failed';
      logLines.push(`✖ Erro: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.runningIds.delete(wh.id);
    }

    const finishedAt = new Date().toISOString();
    const durationMs = Math.max(0, Math.round(performance.now() - startedMs));
    const run: DeployWebhookRun = {
      id: crypto.randomUUID(),
      webhookId: wh.id,
      webhookName: wh.name,
      trigger: ctx.trigger,
      provider: wh.provider,
      branch: ctx.branch,
      commitHash: ctx.commitHash,
      pusher: ctx.pusher,
      status,
      startedAt,
      finishedAt,
      durationMs,
      output: logLines.join('\n').slice(0, MAX_OUTPUT_CHARS),
    };

    await this.withVaultLock(async () => {
      const freshList = await this.loadWebhooks();
      const idx = freshList.findIndex((item) => item.id === wh.id);
      if (idx !== -1) {
        freshList[idx] = {
          ...freshList[idx]!,
          lastTriggeredAt: startedAt,
          lastStatus: status,
          lastCommit: ctx.commitHash ?? freshList[idx]!.lastCommit,
          lastDurationMs: durationMs,
          totalRuns: freshList[idx]!.totalRuns + 1,
        };
        await this.saveWebhooks(freshList);
      }
    });
    await this.appendRun(run);

    await this.deps.audit
      .record({
        actorEmail: ctx.actorEmail,
        action: `host.git.webhook.${ctx.trigger}`,
        resource: 'git-webhook',
        target: `${wh.name} (${wh.repoName})`,
        elevated: true,
        status: status === 'success' ? 'success' : 'error',
        ip: ctx.ip ?? 'unknown',
        metadata: { branch: ctx.branch, commit: ctx.commitHash, durationMs },
      })
      .catch(() => undefined);

    return run;
  }

  async exportForTransfer(includeSecrets: boolean): Promise<StoredDeployWebhook[]> {
    const list = await this.loadWebhooks();
    return list.map((w) => ({
      ...w,
      secret: includeSecrets ? w.secret : '',
    }));
  }

  async importFromTransfer(items: StoredDeployWebhook[]): Promise<{ restored: number }> {
    const sanitized: StoredDeployWebhook[] = [];
    for (const item of items.slice(0, MAX_WEBHOOKS)) {
      try {
        const postActionTarget = this.validatePostAction(
          item.postActionType,
          item.postActionTarget,
        );
        sanitized.push({
          ...item,
          id: item.id || crypto.randomUUID(),
          postActionTarget,
          secret: item.secret?.trim() || crypto.randomBytes(32).toString('hex'),
        });
      } catch {
        // ignora item inválido
      }
    }
    if (sanitized.length > 0) {
      await this.saveWebhooks(sanitized);
    }
    return { restored: sanitized.length };
  }
}
