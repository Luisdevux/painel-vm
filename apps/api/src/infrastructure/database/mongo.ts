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

  constructor(private readonly uri: string) {
    mongoose.set('strictQuery', true);
    mongoose.set('bufferCommands', false);
  }

  async connect(): Promise<void> {
    if (!this.uri.trim()) {
      this.status = 'disabled';
      return;
    }

    this.stopped = false;
    this.status = 'connecting';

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
