import mongoose, { Schema } from 'mongoose';
import type { PanelPreferences } from '@vmcontrol/shared';

export interface MinecraftSettingSubdoc {
  namespace: string;
  workloadKind: 'deployment' | 'statefulset';
  workloadName: string;
  containerName: string;
  serverDir: string;
  backupsDir: string;
}

export interface UserPinSubdoc {
  email: string;
  pinHash: string | null;
  pinUpdatedAt: Date | null;
  pinVersion: number;
  resetRequired: boolean;
  updatedBy: string | null;
}

export interface LocalAuthUserSubdoc {
  email: string;
  passwordHash: string;
  updatedAt: Date;
  sessionVersion: number;
  isOwner: boolean;
}

export interface PanelSettingDoc {
  key: 'global';
  pinHash: string | null;
  pinUpdatedAt: Date | null;
  userPins: UserPinSubdoc[];
  userPinsUpdatedAt: Date | null;
  localUsers: LocalAuthUserSubdoc[];
  localUsersUpdatedAt: Date | null;
  metricsRetentionDays: number;
  preferences: PanelPreferences | null;
  preferencesUpdatedAt: Date | null;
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

const UserPinSchema = new Schema<UserPinSubdoc>(
  {
    email: { type: String, required: true },
    pinHash: { type: String, default: null },
    pinUpdatedAt: { type: Date, default: null },
    pinVersion: { type: Number, default: 1 },
    resetRequired: { type: Boolean, default: false },
    updatedBy: { type: String, default: null },
  },
  { _id: false },
);

const LocalAuthUserSchema = new Schema<LocalAuthUserSubdoc>(
  {
    email: { type: String, required: true },
    passwordHash: { type: String, required: true },
    updatedAt: { type: Date, required: true },
    sessionVersion: { type: Number, default: 1 },
    isOwner: { type: Boolean, default: false },
  },
  { _id: false },
);

const PanelSettingSchema = new Schema<PanelSettingDoc>(
  {
    key: { type: String, required: true, unique: true, default: 'global' },
    pinHash: { type: String, default: null },
    pinUpdatedAt: { type: Date, default: null },
    userPins: { type: [UserPinSchema], default: [] },
    userPinsUpdatedAt: { type: Date, default: null },
    localUsers: { type: [LocalAuthUserSchema], default: [] },
    localUsersUpdatedAt: { type: Date, default: null },
    metricsRetentionDays: { type: Number, default: 30 },
    preferences: { type: Schema.Types.Mixed, default: null },
    preferencesUpdatedAt: { type: Date, default: null },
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
