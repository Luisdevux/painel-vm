import mongoose, { Schema } from 'mongoose';
import type { AuditStatus } from '@vmcontrol/shared';

export interface AuditLogDoc {
  ts: Date;
  actorEmail: string;
  action: string;
  resource: string;
  target: string | null;
  elevated: boolean;
  status: AuditStatus;
  ip: string;
  metadata?: Record<string, unknown>;
}

const AuditLogSchema = new Schema<AuditLogDoc>(
  {
    ts: { type: Date, required: true, default: () => new Date() },
    actorEmail: { type: String, required: true },
    action: { type: String, required: true },
    resource: { type: String, required: true, index: true },
    target: { type: String, default: null },
    elevated: { type: Boolean, default: false },
    status: { type: String, enum: ['success', 'denied', 'error'], required: true, index: true },
    ip: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed },
  },
  {
    collection: 'audit_logs',
    versionKey: false,
  },
);

AuditLogSchema.index({ ts: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const AuditLogModel =
  (mongoose.models.AuditLog as mongoose.Model<AuditLogDoc> | undefined) ??
  mongoose.model<AuditLogDoc>('AuditLog', AuditLogSchema);
