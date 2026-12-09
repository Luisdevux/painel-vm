import mongoose, { Schema } from 'mongoose';
import type { AlertMetricType, AlertRemediationResult, AlertSeverity } from '@vmcontrol/shared';

export interface AlertEventDoc {
  ruleId: string;
  ruleName: string;
  metric: AlertMetricType;
  severity: AlertSeverity;
  state: 'firing' | 'resolved';
  message: string;
  value: number | null;
  notifiedChannels: string[];
  remediationResult?: AlertRemediationResult | null;
  ts: Date;
}

const AlertEventSchema = new Schema<AlertEventDoc>(
  {
    ruleId: { type: String, required: true, index: true },
    ruleName: { type: String, required: true },
    metric: { type: String, required: true },
    severity: { type: String, enum: ['info', 'warning', 'critical'], required: true },
    state: { type: String, enum: ['firing', 'resolved'], required: true },
    message: { type: String, required: true },
    value: { type: Number, default: null },
    notifiedChannels: { type: [String], default: [] },
    remediationResult: { type: Schema.Types.Mixed, default: null },
    ts: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: 'alert_events',
    versionKey: false,
  },
);

AlertEventSchema.index({ ts: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

export const AlertEventModel =
  (mongoose.models.AlertEvent as mongoose.Model<AlertEventDoc> | undefined) ??
  mongoose.model<AlertEventDoc>('AlertEvent', AlertEventSchema);
