import mongoose, { Schema } from 'mongoose';

export interface BackupRunDoc {
  runId: string;
  policyId: string;
  policyName: string;
  sourceType: string;
  status: 'running' | 'success' | 'error';
  startedAt: Date;
  finishedAt: Date | null;
  sizeBytes: number;
  objectKey: string | null;
  encrypted: boolean;
  message: string | null;
}

const BackupRunSchema = new Schema<BackupRunDoc>(
  {
    runId: { type: String, required: true, unique: true },
    policyId: { type: String, required: true },
    policyName: { type: String, required: true },
    sourceType: { type: String, required: true },
    status: { type: String, enum: ['running', 'success', 'error'], required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    sizeBytes: { type: Number, default: 0 },
    objectKey: { type: String, default: null },
    encrypted: { type: Boolean, default: false },
    message: { type: String, default: null },
  },
  { collection: 'backup_runs' },
);

BackupRunSchema.index({ startedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 180 });

export const BackupRunModel =
  (mongoose.models.BackupRun as mongoose.Model<BackupRunDoc> | undefined) ??
  mongoose.model<BackupRunDoc>('BackupRun', BackupRunSchema);
