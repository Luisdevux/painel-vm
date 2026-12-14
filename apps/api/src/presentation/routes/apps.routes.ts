import type { FastifyInstance } from 'fastify';
import {
  MinecraftConfigSchema,
  MinecraftGracefulPowerBodySchema,
  MinecraftIconUploadBodySchema,
  MinecraftJsonConfigNameSchema,
  MinecraftJsonConfigUpdateBodySchema,
  MinecraftJvmUpdateBodySchema,
  MinecraftModrinthInstallBodySchema,
  MinecraftPlayerActionBodySchema,
  MinecraftPropertiesUpdateBodySchema,
  MinecraftRconBodySchema,
  MinecraftToggleDatapackBodySchema,
  MinecraftToggleModBodySchema,
} from '@vmcontrol/shared';
import type { MinecraftService } from '../../application/apps/minecraft.service.js';
import type { ProjectsService } from '../../application/apps/projects.service.js';
import type { AuditService } from '../../application/audit/audit.service.js';
import { ValidationError } from '../../domain/errors/app-error.js';
import { buildContentDisposition } from '../../domain/policies/file-archive-policy.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export async function registerAppsRoutes(
  app: FastifyInstance,
  deps: {
    minecraft: MinecraftService;
    projects: ProjectsService;
    audit: AuditService;
  },
): Promise<void> {
  // --- HUB PROJETOS & CI/CD (DINÂMICO) ---
  app.get('/api/apps/projects', async () => deps.projects.getOverview());

  // --- HUB MINECRAFT (DINÂMICO) ---
  app.get('/api/apps/minecraft/status', async () => deps.minecraft.getStatus());
  app.get('/api/apps/minecraft/ping', async () => deps.minecraft.getLivePing());

  // Server Icon (64×64 PNG)
  app.get('/api/apps/minecraft/icon', async (_request, reply) => {
    const icon = await deps.minecraft.getServerIcon();
    reply
      .header('Content-Type', 'image/png')
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff');
    return reply.send(icon.buffer);
  });

  app.put('/api/apps/minecraft/icon', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftIconUploadBodySchema.parse(request.body);
    const res = await deps.minecraft.uploadServerIcon(body.dataBase64);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.icon.update',
      resource: 'minecraft',
      target: 'server-icon.png',
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { sizeBytes: res.sizeBytes },
    });
    return res;
  });

  app.delete('/api/apps/minecraft/icon', { preHandler: requireSudoMiddleware }, async (request) => {
    const res = await deps.minecraft.deleteServerIcon();
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.icon.delete',
      resource: 'minecraft',
      target: 'server-icon.png',
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  app.post('/api/apps/minecraft/power/graceful', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftGracefulPowerBodySchema.parse(request.body);
    const res = await deps.minecraft.gracefulPower(body);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: `minecraft.power.graceful_${body.action}`,
      resource: 'minecraft',
      target: `${body.action} (${body.countdownSeconds}s)`,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { countdownSeconds: body.countdownSeconds, reason: body.reason },
    });
    return res;
  });

  // Jogadores, ACLs e Proxy de Avatar 2D (compatível com CSP img-src 'self')
  app.get('/api/apps/minecraft/players', async () => deps.minecraft.getPlayersOverview());

  app.get('/api/apps/minecraft/players/:nameOrUuid/avatar', async (request, reply) => {
    const { nameOrUuid } = request.params as { nameOrUuid: string };
    const png = await deps.minecraft.getPlayerAvatar(nameOrUuid);
    if (!png) {
      return reply.status(404).send({ code: 'NOT_FOUND', message: 'Avatar não disponível.' });
    }
    reply
      .header('Content-Type', 'image/png')
      .header('Cache-Control', 'private, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff');
    return reply.send(png);
  });

  app.post('/api/apps/minecraft/players/action', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftPlayerActionBodySchema.parse(request.body);
    const res = await deps.minecraft.executePlayerAction(body);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: `minecraft.player.${body.action}`,
      resource: 'minecraft-player',
      target: body.target,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { appliedVia: res.appliedVia, gamemode: body.gamemode },
    });
    return res;
  });

  // Modrinth Search & Install
  app.get('/api/apps/minecraft/modrinth/search', async (request) => {
    const query = request.query as { q?: string; gameVersion?: string; loader?: string };
    return deps.minecraft.searchModrinth({
      query: query.q ?? '',
      gameVersion: query.gameVersion,
      loader: query.loader,
    });
  });

  app.post('/api/apps/minecraft/modrinth/install', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftModrinthInstallBodySchema.parse(request.body);
    const res = await deps.minecraft.installModrinthMod(body);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.modrinth.install',
      resource: 'minecraft-mod',
      target: res.fileName,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: {
        projectId: body.projectId,
        versionNumber: res.versionNumber,
        sha512Verified: res.sha512Verified,
      },
    });
    return res;
  });

  // Crash Reports, Mundos, Datapacks e JVM
  app.get('/api/apps/minecraft/crash-reports', async () => deps.minecraft.listCrashReports());

  app.get('/api/apps/minecraft/crash-reports/:fileName', async (request) => {
    const { fileName } = request.params as { fileName: string };
    return deps.minecraft.readCrashReport(fileName);
  });

  app.get('/api/apps/minecraft/worlds', async () => deps.minecraft.listWorlds());

  app.post('/api/apps/minecraft/datapacks/toggle', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftToggleDatapackBodySchema.parse(request.body);
    const res = await deps.minecraft.toggleDatapack(body.worldName, body.fileName, body.enable);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: body.enable ? 'minecraft.datapack.enable' : 'minecraft.datapack.disable',
      resource: 'minecraft-datapack',
      target: `${body.worldName}/${body.fileName}`,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  app.post(
    '/api/apps/minecraft/worlds/:worldName/datapacks/upload',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { worldName } = request.params as { worldName: string };
      const part = await request.file();
      if (!part) throw new ValidationError('Nenhum arquivo .zip de datapack enviado.');
      const dp = await deps.minecraft.uploadDatapackStream(worldName, part.filename, part.file);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'minecraft.datapack.upload',
        resource: 'minecraft-datapack',
        target: `${worldName}/${dp.fileName}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return dp;
    },
  );

  app.get('/api/apps/minecraft/jvm', async () => deps.minecraft.getJvmConfig());

  app.put('/api/apps/minecraft/jvm', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftJvmUpdateBodySchema.parse(request.body);
    const res = await deps.minecraft.updateJvmConfig(body.rawArgs);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.jvm.update',
      resource: 'minecraft',
      target: 'user_jvm_args.txt',
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { xmsMb: res.xmsMb, xmxMb: res.xmxMb, preset: res.preset },
    });
    return res;
  });

  app.put('/api/apps/minecraft/config', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftConfigSchema.parse(request.body);
    const saved = await deps.minecraft.saveConfig(body);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.config.update',
      resource: 'minecraft',
      target: `${saved.namespace}/${saved.workloadName}`,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: saved,
    });
    return saved;
  });

  app.post('/api/apps/minecraft/power/:action', { preHandler: requireSudoMiddleware }, async (request) => {
    const { action } = request.params as { action: string };
    if (action !== 'start' && action !== 'stop' && action !== 'restart') {
      throw new ValidationError('Ação inválida. Use start, stop ou restart.');
    }
    const res = await deps.minecraft.setPower(action);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: `minecraft.power.${action}`,
      resource: 'minecraft',
      target: action,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  app.post('/api/apps/minecraft/rcon', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftRconBodySchema.parse(request.body);
    const res = await deps.minecraft.executeRcon(body.command);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.rcon',
      resource: 'minecraft',
      target: body.command.slice(0, 120),
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  // Mods
  app.get('/api/apps/minecraft/mods', async () => deps.minecraft.listMods());

  app.post('/api/apps/minecraft/mods/toggle', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftToggleModBodySchema.parse(request.body);
    const res = await deps.minecraft.toggleMod(body.fileName, body.enable);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: body.enable ? 'minecraft.mod.enable' : 'minecraft.mod.disable',
      resource: 'minecraft-mod',
      target: body.fileName,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  app.post('/api/apps/minecraft/mods/upload', { preHandler: requireSudoMiddleware }, async (request) => {
    const part = await request.file();
    if (!part) throw new ValidationError('Nenhum arquivo .jar enviado.');
    const mod = await deps.minecraft.uploadModStream(part.filename, part.file);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.mod.upload',
      resource: 'minecraft-mod',
      target: mod.fileName,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { sizeBytes: mod.sizeBytes },
    });
    return mod;
  });

  app.delete('/api/apps/minecraft/mods/:fileName', { preHandler: requireSudoMiddleware }, async (request) => {
    const { fileName } = request.params as { fileName: string };
    await deps.minecraft.deleteMod(fileName);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.mod.delete',
      resource: 'minecraft-mod',
      target: fileName,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return { ok: true };
  });

  // Configs visuais (rcon.password mascarado se Sudo não estiver ativo)
  app.get('/api/apps/minecraft/properties', async (request) =>
    deps.minecraft.getProperties({ revealSecrets: Boolean(request.actor?.sudoActive) }),
  );

  app.put('/api/apps/minecraft/properties', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = MinecraftPropertiesUpdateBodySchema.parse(request.body);
    const res = await deps.minecraft.updateProperties(body.entries, { merge: Boolean(body.merge) });
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.properties.update',
      resource: 'minecraft',
      target: 'server.properties',
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  app.get('/api/apps/minecraft/json/:fileName', async (request) => {
    const { fileName } = request.params as { fileName: string };
    const safeName = MinecraftJsonConfigNameSchema.parse(fileName);
    return deps.minecraft.getJsonConfig(safeName);
  });

  app.put('/api/apps/minecraft/json/:fileName', { preHandler: requireSudoMiddleware }, async (request) => {
    const { fileName } = request.params as { fileName: string };
    const safeName = MinecraftJsonConfigNameSchema.parse(fileName);
    const body = MinecraftJsonConfigUpdateBodySchema.parse(request.body);
    const res = await deps.minecraft.updateJsonConfig(safeName, body.raw);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.json.update',
      resource: 'minecraft',
      target: safeName,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  // Backups & Restore
  app.get('/api/apps/minecraft/backups', async () => deps.minecraft.listBackups());

  app.post('/api/apps/minecraft/backups', { preHandler: requireSudoMiddleware }, async (request) => {
    const res = await deps.minecraft.createBackup();
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'minecraft.backup.create',
      resource: 'minecraft-backup',
      target: res.fileName,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return res;
  });

  app.post(
    '/api/apps/minecraft/backups/:fileName/restore',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { fileName } = request.params as { fileName: string };
      const res = await deps.minecraft.restoreBackup(fileName);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'minecraft.backup.restore',
        resource: 'minecraft-backup',
        target: fileName,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { safetyBackupFile: res.safetyBackupFile },
      });
      return res;
    },
  );

  app.get(
    '/api/apps/minecraft/backups/:fileName/download',
    { preHandler: requireSudoMiddleware },
    async (request, reply) => {
      const { fileName } = request.params as { fileName: string };
      const dl = await deps.minecraft.prepareBackupDownload(fileName);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'minecraft.backup.download',
        resource: 'minecraft-backup',
        target: fileName,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      reply
        .header('Content-Type', 'application/gzip')
        .header('Content-Disposition', buildContentDisposition(dl.fileName))
        .header('Content-Length', String(dl.sizeBytes))
        .header('X-Content-Type-Options', 'nosniff');
      return reply.send(dl.stream);
    },
  );

  app.post(
    '/api/apps/minecraft/backups/upload',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const part = await request.file();
      if (!part) throw new ValidationError('Nenhum arquivo .tar.gz enviado.');
      const backup = await deps.minecraft.uploadBackupStream(part.filename, part.file);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'minecraft.backup.upload',
        resource: 'minecraft-backup',
        target: backup.fileName,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { sizeBytes: backup.sizeBytes },
      });
      return backup;
    },
  );

  app.delete(
    '/api/apps/minecraft/backups/:fileName',
    { preHandler: requireSudoMiddleware },
    async (request) => {
      const { fileName } = request.params as { fileName: string };
      await deps.minecraft.deleteBackup(fileName);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'minecraft.backup.delete',
        resource: 'minecraft-backup',
        target: fileName,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );
}
