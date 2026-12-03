import type { CommandSnippet, CreateSnippetBody, UpdateSnippetBody } from '@vmcontrol/shared';
import { DbUnavailableError, NotFoundError } from '../../domain/errors/app-error.js';
import { CommandSnippetModel } from '../../infrastructure/database/models/command-snippet.model.js';
import type { MongoManager } from '../../infrastructure/database/mongo.js';

export class SnippetsService {
  constructor(private readonly mongo: MongoManager) {}

  async list(): Promise<CommandSnippet[]> {
    if (!this.mongo.isConnected()) {
      return [];
    }
    const docs = await CommandSnippetModel.find().sort({ createdAt: -1 }).lean();
    return docs.map((d) => ({
      id: String(d._id),
      name: d.name,
      category: d.category,
      command: d.command,
      description: d.description,
      requiresSudo: d.requiresSudo,
      createdAt: d.createdAt.toISOString(),
    }));
  }

  async create(body: CreateSnippetBody): Promise<CommandSnippet> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('MongoDB Atlas desconectado — não foi possível salvar o snippet.');
    }
    const created = await CommandSnippetModel.create({
      name: body.name,
      category: body.category,
      command: body.command,
      description: body.description,
      requiresSudo: body.requiresSudo,
    });
    return {
      id: String(created._id),
      name: created.name,
      category: created.category,
      command: created.command,
      description: created.description,
      requiresSudo: created.requiresSudo,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async update(id: string, body: UpdateSnippetBody): Promise<CommandSnippet> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('MongoDB Atlas desconectado — não foi possível atualizar o snippet.');
    }
    const updated = await CommandSnippetModel.findByIdAndUpdate(
      id,
      {
        $set: {
          name: body.name,
          category: body.category,
          command: body.command,
          description: body.description ?? '',
          requiresSudo: body.requiresSudo,
        },
      },
      { new: true },
    ).lean();
    if (!updated) {
      throw new NotFoundError('Snippet não encontrado.');
    }
    return {
      id: String(updated._id),
      name: updated.name,
      category: updated.category,
      command: updated.command,
      description: updated.description,
      requiresSudo: updated.requiresSudo,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async remove(id: string): Promise<void> {
    if (!this.mongo.isConnected()) {
      throw new DbUnavailableError('MongoDB Atlas desconectado.');
    }
    const deleted = await CommandSnippetModel.findByIdAndDelete(id);
    if (!deleted) {
      throw new NotFoundError('Snippet não encontrado.');
    }
  }
}
