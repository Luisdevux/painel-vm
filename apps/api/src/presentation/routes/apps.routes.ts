import type { FastifyInstance } from 'fastify';
import {
  MinecraftConfigSchema,
  MinecraftJsonConfigNameSchema,
  MinecraftJsonConfigUpdateBodySchema,
  MinecraftPropertiesUpdateBodySchema,
  MinecraftRconBodySchema,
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
    const res = await deps.minecraft.updateProperties(body.entries);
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
