import type { FastifyInstance } from 'fastify';
import {
  FileBatchBodySchema,
  FileBatchZipBodySchema,
  FileChmodBodySchema,
  FileDeleteBodySchema,
  FileExtractBodySchema,
  FileMkdirBodySchema,
  FileRenameBodySchema,
  FileWriteBodySchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { FileManagerService } from '../../application/files/file-manager.service.js';
import { ValidationError } from '../../domain/errors/app-error.js';
import { buildContentDisposition } from '../../domain/policies/file-archive-policy.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

function parseBoolQuery(val?: string): boolean {
  return val === 'true' || val === '1';
}

export async function registerFilesRoutes(
  app: FastifyInstance,
  deps: { files: FileManagerService; audit: AuditService },
): Promise<void> {
  app.get('/api/files/list', async (request) => {
    const q = request.query as { path?: string; rootMode?: string };
    const rootMode = parseBoolQuery(q.rootMode);
    return deps.files.listDirectory(q.path ?? '/', rootMode, Boolean(request.actor?.sudoActive));
  });

  app.get('/api/files/read', async (request) => {
    const q = request.query as { path?: string; rootMode?: string };
    if (!q.path) throw new ValidationError('Parâmetro path é obrigatório.');
    const rootMode = parseBoolQuery(q.rootMode);
    return deps.files.readFile(q.path, rootMode, Boolean(request.actor?.sudoActive));
  });

  app.get('/api/files/search', async (request) => {
    const q = request.query as { path?: string; q?: string; rootMode?: string };
    const rootMode = parseBoolQuery(q.rootMode);
    return deps.files.searchFiles(q.path ?? '/', q.q ?? '', rootMode, Boolean(request.actor?.sudoActive));
  });

  app.get('/api/files/download', async (request, reply) => {
    const q = request.query as { path?: string; rootMode?: string };
    if (!q.path) throw new ValidationError('Parâmetro path é obrigatório.');
    const rootMode = parseBoolQuery(q.rootMode);
    const dl = await deps.files.prepareDownload(q.path, rootMode, Boolean(request.actor?.sudoActive));
    if (rootMode) {
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'files.download.root',
        resource: 'file',
        target: q.path,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
    }

    reply
      .header('Content-Type', dl.contentType)
      .header('Content-Disposition', buildContentDisposition(dl.fileName))
      .header('X-Content-Type-Options', 'nosniff');
    if (dl.sizeBytes !== undefined) {
      reply.header('Content-Length', String(dl.sizeBytes));
    }
    return reply.send(dl.stream);
  });

  app.get('/api/files/preview', async (request, reply) => {
    const q = request.query as { path?: string; rootMode?: string };
    if (!q.path) throw new ValidationError('Parâmetro path é obrigatório.');
    const rootMode = parseBoolQuery(q.rootMode);
    const preview = await deps.files.preparePreview(q.path, rootMode, Boolean(request.actor?.sudoActive));
    if (rootMode) {
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'files.preview.root',
        resource: 'file',
        target: q.path,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
    }
    reply
      .header('Content-Type', preview.contentType)
      .header('Content-Disposition', `inline; filename="${preview.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`)
      .header('Content-Length', String(preview.sizeBytes))
      .header('X-Content-Type-Options', 'nosniff')
      .header('X-Frame-Options', 'SAMEORIGIN');
    if (preview.isSvg) {
      reply.header('Content-Security-Policy', "sandbox; frame-ancestors 'self'");
    } else {
      reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'self'");
    }
    return reply.send(preview.stream);
  });

  app.post('/api/files/batch', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = FileBatchBodySchema.parse(request.body);
    const result = await deps.files.batchAction(body, true);
    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: `files.batch.${body.action}`,
      resource: 'file',
      target: `${body.paths.length} item(ns)`,
      elevated: true,
      status: result.errors.length === 0 ? 'success' : 'error',
      ip: request.ip,
      metadata: { processed: result.processed, errors: result.errors.slice(0, 5) },
    });
    return result;
  });

  app.post('/api/files/batch/zip', async (request, reply) => {
    const body = FileBatchZipBodySchema.parse(request.body);
    const zip = await deps.files.prepareBatchZip(
      body.paths,
      body.rootMode,
      Boolean(request.actor?.sudoActive),
    );
    if (body.rootMode) {
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'files.batch.zip.root',
        resource: 'file',
        target: `${body.paths.length} item(ns)`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
    }
    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', buildContentDisposition(zip.fileName))
      .header('X-Content-Type-Options', 'nosniff');
    return reply.send(zip.stream);
  });

  app.post('/api/files/write', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = FileWriteBodySchema.parse(request.body);
    const result = await deps.files.writeFile(body.path, body.content, body.rootMode, true);

    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'files.write',
      resource: 'file',
      target: result.path,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { rootMode: body.rootMode, sizeBytes: result.sizeBytes },
    });
    return result;
  });

  app.post('/api/files/mkdir', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = FileMkdirBodySchema.parse(request.body);
    const result = await deps.files.createDirectory(body.path, body.rootMode, true);

    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'files.mkdir',
      resource: 'directory',
      target: result.path,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return result;
  });

  app.post('/api/files/rename', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = FileRenameBodySchema.parse(request.body);
    const result = await deps.files.renamePath(body.fromPath, body.toPath, body.rootMode, true);

    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'files.rename',
      resource: 'file',
      target: `${result.fromPath} -> ${result.toPath}`,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });
    return result;
  });

  app.post('/api/files/delete', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = FileDeleteBodySchema.parse(request.body);
    await deps.files.deletePath(body.path, body.rootMode, true);

    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'files.delete',
      resource: 'file',
      target: body.path,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { rootMode: body.rootMode },
    });
    return { ok: true };
  });

  app.post('/api/files/chmod', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = FileChmodBodySchema.parse(request.body);
    const result = await deps.files.chmodPath(body.path, body.mode, body.rootMode, true);

    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'files.chmod',
      resource: 'file',
      target: result.path,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { mode: result.modeOctal, rootMode: body.rootMode },
    });
    return result;
  });

  app.post('/api/files/extract', { preHandler: requireSudoMiddleware }, async (request) => {
    const body = FileExtractBodySchema.parse(request.body);
    const result = await deps.files.extractArchive(
      body.archivePath,
      body.destinationPath,
      body.rootMode,
      true,
    );

    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'files.extract',
      resource: 'archive',
      target: body.archivePath,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: result,
    });
    return result;
  });

  // Upload streaming via @fastify/multipart (sem base64 em memória!)
  app.post('/api/files/upload', { preHandler: requireSudoMiddleware }, async (request) => {
    const q = request.query as { path?: string; rootMode?: string };
    const targetDir = q.path ?? '/';
    const rootMode = parseBoolQuery(q.rootMode);

    const part = await request.file();
    if (!part) {
      throw new ValidationError('Nenhum arquivo enviado no corpo multipart.');
    }

    const saved = await deps.files.saveUploadedStream(
      targetDir,
      part.filename,
      part.file,
      rootMode,
      true,
    );

    void deps.audit.record({
      actorEmail: request.actor?.email ?? 'unknown',
      action: 'files.upload',
      resource: 'file',
      target: saved.path,
      elevated: true,
      status: 'success',
      ip: request.ip,
      metadata: { sizeBytes: saved.sizeBytes, rootMode },
    });
    return saved;
  });
}
