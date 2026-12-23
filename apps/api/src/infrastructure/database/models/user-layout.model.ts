import mongoose, { Schema } from 'mongoose';
import type { OverviewWidget, UserAppearance } from '@vmcontrol/shared';

export interface UserLayoutDoc {
  email: string;
  overview: OverviewWidget[] | null;
  sidebarHidden: string[] | null;
  appearance: UserAppearance | null;
  updatedAt: Date;
}

const UserLayoutSchema = new Schema<UserLayoutDoc>(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    overview: { type: Schema.Types.Mixed, default: null },
    sidebarHidden: { type: Schema.Types.Mixed, default: null },
    appearance: { type: Schema.Types.Mixed, default: null },
  },
  {
    collection: 'user_layouts',
    timestamps: { createdAt: false, updatedAt: true },
    versionKey: false,
  },
);

export const UserLayoutModel =
  (mongoose.models.UserLayout as mongoose.Model<UserLayoutDoc> | undefined) ??
  mongoose.model<UserLayoutDoc>('UserLayout', UserLayoutSchema);
