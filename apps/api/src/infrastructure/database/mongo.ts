import mongoose from 'mongoose';
import type { MongoConnectionStatus } from '@vmcontrol/shared';

export interface MongoState {
  status: MongoConnectionStatus;
  database: string | null;
  lastError: string | null;
}

/**
 * Gerenciador resiliente de conexão Mongoose com MongoDB Atlas.
 * Configura bufferCommands=false para que nenhuma rota trave se o Atlas oscilar.
 */
export class MongoManager {
  private status: MongoConnectionStatus = 'disabled';
  private lastError: string | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private switchChain: Promise<unknown> = Promise.resolve();

  constructor(private uri: string) {
    mongoose.set('strictQuery', true);
    mongoose.set('bufferCommands', false);
  }

  private attachConnectionListeners(): void {
    mongoose.connection.removeAllListeners('connected');
    mongoose.connection.removeAllListeners('disconnected');
    mongoose.connection.removeAllListeners('error');

    mongoose.connection.on('connected', () => {
      this.status = 'connected';
      this.lastError = null;
    });

    mongoose.connection.on('disconnected', () => {
      if (!this.stopped) {
        this.status = 'disconnected';
        this.scheduleReconnect();
      }
    });

    mongoose.connection.on('error', (err: Error) => {
      this.lastError = err.message;
      if (mongoose.connection.readyState !== 1) {
        this.status = 'disconnected';
      }
    });
  }

  getUri(): string {
    return this.uri;
  }

  async switchUri(newUri: string): Promise<void> {
    const task = this.switchChain.then(() => this.performSwitchUri(newUri));
    this.switchChain = task.then(
      () => undefined,
      () => undefined,
    );
    return task;
  }

  private async performSwitchUri(newUri: string): Promise<void> {
    const previousUri = this.uri;
    const trimmed = newUri.trim();

    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    if (!trimmed) {
      this.uri = '';
      await this.disconnect();
      return;
    }

    this.stopped = true;
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close().catch(() => undefined);
    }

    this.uri = trimmed;
    this.stopped = false;
    this.status = 'connecting';
    this.attachConnectionListeners();

    try {
      await mongoose.connect(this.uri, {
        serverSelectionTimeoutMS: 8000,
        socketTimeoutMS: 15000,
        maxPoolSize: 10,
      });
      this.status = 'connected';
      this.lastError = null;
    } catch (err) {
      // Rollback automático para a URI anterior se a nova conexão falhar
      this.uri = previousUri;
      if (previousUri.trim()) {
        await mongoose
          .connect(previousUri, {
            serverSelectionTimeoutMS: 6000,
            socketTimeoutMS: 15000,
            maxPoolSize: 10,
          })
          .then(() => {
            this.status = 'connected';
            this.lastError = null;
          })
          .catch(() => {
            this.status = 'disconnected';
            this.scheduleReconnect();
          });
      } else {
        this.status = 'disabled';
      }
      throw err;
    }
  }

  async connect(): Promise<void> {
    if (!this.uri.trim()) {
      this.status = 'disabled';
      return;
    }

    this.stopped = false;
    this.status = 'connecting';
    this.attachConnectionListeners();

    await this.attemptConnect();
  }

  private async attemptConnect(): Promise<void> {
    if (this.stopped || !this.uri.trim()) return;
    try {
      this.status = 'connecting';
      await mongoose.connect(this.uri, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 15000,
        maxPoolSize: 10,
      });
      this.status = 'connected';
      this.lastError = null;
    } catch (err) {
      this.status = 'disconnected';
      this.lastError = err instanceof Error ? err.message : 'Erro desconhecido ao conectar no Atlas';
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.attemptConnect();
    }, 15_000);
    this.retryTimer.unref();
  }

  isConnected(): boolean {
    return this.status === 'connected' && mongoose.connection.readyState === 1;
  }

  getState(): MongoState {
    return {
      status: this.status,
      database: this.isConnected() ? (mongoose.connection.db?.databaseName ?? null) : null,
      lastError: this.lastError,
    };
  }

  async disconnect(): Promise<void> {
    this.stopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    this.status = this.uri.trim() ? 'disconnected' : 'disabled';
  }
}
