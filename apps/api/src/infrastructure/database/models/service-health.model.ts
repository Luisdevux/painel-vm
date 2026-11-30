import mongoose, { Schema } from 'mongoose';

export interface ServiceHealthDoc {
  ts: Date;
  meta: {
    target: string;
    kind: 'http' | 'tunnel';
  };
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error?: string;
}

const ServiceHealthSchema = new Schema<ServiceHealthDoc>(
  {
    ts: { type: Date, required: true },
    meta: {
      target: { type: String, required: true },
      kind: { type: String, enum: ['http', 'tunnel'], required: true },
    },
    ok: { type: Boolean, required: true },
    statusCode: { type: Number, default: null },
    latencyMs: { type: Number, required: true },
    error: { type: String },
  },
  {
    collection: 'service_health',
    timeseries: {
      timeField: 'ts',
      metaField: 'meta',
      granularity: 'minutes',
    },
    expireAfterSeconds: 35 * 24 * 60 * 60,
    versionKey: false,
  },
);

export const ServiceHealthModel =
  (mongoose.models.ServiceHealth as mongoose.Model<ServiceHealthDoc> | undefined) ??
  mongoose.model<ServiceHealthDoc>('ServiceHealth', ServiceHealthSchema);
