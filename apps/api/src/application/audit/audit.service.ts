import crypto from 'node:crypto';
import type { AuditEntry, AuditListResponse, AuditQuery, AuditStatus } from '@vmcontrol/shared';
import { AuditLogModel } from '../../infrastructure/database/models/audit-log.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';

export interface RecordAuditInput {
  actorEmail: string;
  action: string;
  resource: string;
  target?: string | null;
  elevated?: boolean;
  status: AuditStatus;
  ip: string;
  metadata?: Record<string, unknown>;
}

const MAX_MEMORY_ITEMS = 200;

export class AuditService {
  private readonly memoryRing: AuditEntry[] = [];

  constructor(private readonly mongo: MongoManager) {}

  async record(input: RecordAuditInput): Promise<void> {
    const now = new Date();
    const entry: AuditEntry = {
      id: crypto.randomUUID(),
      ts: now.toISOString(),
      actorEmail: input.actorEmail,
      action: input.action,
      resource: input.resource,
      target: input.target ?? null,
      elevated: input.elevated ?? false,
      status: input.status,
      ip: input.ip,
      metadata: input.metadata,
    };

    this.memoryRing.unshift(entry);
    if (this.memoryRing.length > MAX_MEMORY_ITEMS) {
      this.memoryRing.length = MAX_MEMORY_ITEMS;
    }

    if (this.mongo.isConnected()) {
      try {
        await AuditLogModel.create({
          ts: now,
          actorEmail: entry.actorEmail,
          action: entry.action,
          resource: entry.resource,
          target: entry.target,
          elevated: entry.elevated,
          status: entry.status,
          ip: entry.ip,
          metadata: entry.metadata,
        });
      } catch {
        // Nunca interrompe operação principal por falha de persistência de auditoria
      }
    }
  }

  async list(query: AuditQuery): Promise<AuditListResponse> {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, query.pageSize ?? query.limit ?? 50));
    const skip = (page - 1) * pageSize;
    const search = query.search?.trim();

    if (this.mongo.isConnected()) {
      try {
        const filter: Record<string, unknown> = {};
        if (query.resource) filter.resource = query.resource;
        if (query.status) filter.status = query.status;
        if (query.elevated === 'true') filter.elevated = true;
        else if (query.elevated === 'false') filter.elevated = false;
        if (search) {
          const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const rx = new RegExp(escaped, 'i');
          filter.$or = [
            { action: rx },
            { resource: rx },
            { target: rx },
            { actorEmail: rx },
            { ip: rx },
          ];
        }

        const [total, docs] = await Promise.all([
          AuditLogModel.countDocuments(filter),
          AuditLogModel.find(filter).sort({ ts: -1 }).skip(skip).limit(pageSize).lean(),
        ]);

        return {
          source: 'mongodb',
          total,
          page,
          pageSize,
          items: docs.map((d) => ({
            id: String(d._id),
            ts: d.ts.toISOString(),
            actorEmail: d.actorEmail,
            action: d.action,
            resource: d.resource,
            target: d.target ?? null,
            elevated: d.elevated,
            status: d.status,
            ip: d.ip,
            metadata: d.metadata,
          })),
        };
      } catch {
        // Degradação graciosa para ring-buffer em memória
      }
    }

    const searchLower = search?.toLowerCase();
    const filtered = this.memoryRing.filter((item) => {
      if (query.resource && item.resource !== query.resource) return false;
      if (query.status && item.status !== query.status) return false;
      if (query.elevated === 'true' && !item.elevated) return false;
      if (query.elevated === 'false' && item.elevated) return false;
      if (searchLower) {
        const hay = `${item.action} ${item.resource} ${item.target ?? ''} ${item.actorEmail} ${item.ip}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    return {
      source: 'memory',
      total: filtered.length,
      page,
      pageSize,
      items: filtered.slice(skip, skip + pageSize),
    };
  }
}
