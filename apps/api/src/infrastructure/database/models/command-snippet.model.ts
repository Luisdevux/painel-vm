import mongoose, { Schema } from 'mongoose';
import type { SnippetCategory } from '@vmcontrol/shared';

export interface CommandSnippetDoc {
  name: string;
  category: SnippetCategory;
  command: string;
  description?: string;
  requiresSudo: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CommandSnippetSchema = new Schema<CommandSnippetDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    category: { type: String, enum: ['host', 'rcon', 'k8s', 'docker'], required: true, index: true },
    command: { type: String, required: true, trim: true, maxlength: 500 },
    description: { type: String, trim: true, maxlength: 240 },
    requiresSudo: { type: Boolean, default: false },
  },
  {
    collection: 'command_snippets',
    timestamps: true,
    versionKey: false,
  },
);

export const CommandSnippetModel =
  (mongoose.models.CommandSnippet as mongoose.Model<CommandSnippetDoc> | undefined) ??
  mongoose.model<CommandSnippetDoc>('CommandSnippet', CommandSnippetSchema);
