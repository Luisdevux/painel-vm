import mongoose, { Schema } from 'mongoose';

export interface MinecraftSettingSubdoc {
  namespace: string;
  workloadKind: 'deployment' | 'statefulset';
  workloadName: string;
  containerName: string;
  serverDir: string;
  backupsDir: string;
}

export interface PanelSettingDoc {
  key: 'global';
  pinHash: string | null;
  pinUpdatedAt: Date | null;
  metricsRetentionDays: number;
  allowedEmails: string[];
  allowedEmailsUpdatedAt: Date | null;
  healthChecksSeeded: boolean;
  minecraftConfig: MinecraftSettingSubdoc | null;
  encryptedVault: Record<string, string>;
  encryptedVaultUpdatedAt: Date | null;
  updatedAt: Date;
}

const MinecraftSettingSchema = new Schema<MinecraftSettingSubdoc>(
  {
    namespace: { type: String, required: true },
    workloadKind: { type: String, enum: ['deployment', 'statefulset'], required: true },
    workloadName: { type: String, required: true },
    containerName: { type: String, required: true },
    serverDir: { type: String, required: true },
    backupsDir: { type: String, required: true },
  },
  { _id: false },
);

const PanelSettingSchema = new Schema<PanelSettingDoc>(
  {
    key: { type: String, required: true, unique: true, default: 'global' },
    pinHash: { type: String, default: null },
    pinUpdatedAt: { type: Date, default: null },
    metricsRetentionDays: { type: Number, default: 30 },
    allowedEmails: { type: [String], default: [] },
    allowedEmailsUpdatedAt: { type: Date, default: null },
    healthChecksSeeded: { type: Boolean, default: false },
    minecraftConfig: { type: MinecraftSettingSchema, default: null },
    encryptedVault: { type: Schema.Types.Mixed, default: () => ({}) },
    encryptedVaultUpdatedAt: { type: Date, default: null },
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
