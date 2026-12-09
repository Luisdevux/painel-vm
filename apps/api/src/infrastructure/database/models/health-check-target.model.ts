import mongoose, { Schema } from 'mongoose';

export interface HealthCheckTargetDoc {
  name: string;
  url: string;
  enabled: boolean;
  publicVisible: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const HealthCheckTargetSchema = new Schema<HealthCheckTargetDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    url: { type: String, required: true, trim: true, unique: true, maxlength: 300 },
    enabled: { type: Boolean, default: true },
    publicVisible: { type: Boolean, default: false },
  },
  {
    collection: 'health_check_targets',
    timestamps: true,
    versionKey: false,
  },
);

export const HealthCheckTargetModel =
  (mongoose.models.HealthCheckTarget as mongoose.Model<HealthCheckTargetDoc> | undefined) ??
  mongoose.model<HealthCheckTargetDoc>('HealthCheckTarget', HealthCheckTargetSchema);
