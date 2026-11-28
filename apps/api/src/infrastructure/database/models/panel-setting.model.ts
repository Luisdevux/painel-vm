import mongoose, { Schema } from 'mongoose';

export interface PanelSettingDoc {
  key: 'global';
  pinHash: string | null;
  pinUpdatedAt: Date | null;
  metricsRetentionDays: number;
  updatedAt: Date;
}

const PanelSettingSchema = new Schema<PanelSettingDoc>(
  {
    key: { type: String, required: true, unique: true, default: 'global' },
    pinHash: { type: String, default: null },
    pinUpdatedAt: { type: Date, default: null },
    metricsRetentionDays: { type: Number, default: 30 },
  },
  {
    collection: 'panel_settings',
    timestamps: { createdAt: false, updatedAt: true },
    versionKey: false,
  },
);

export const PanelSettingModel =
  (mongoose.models.PanelSetting as mongoose.Model<PanelSettingDoc> | undefined) ??
  mongoose.model<PanelSettingDoc>('PanelSetting', PanelSettingSchema);
