import fs from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { AppError, NotFoundError, ValidationError } from '../../domain/errors/app-error.js';

export interface DockerRequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: unknown;
  timeoutMs?: number;
}

/**
 * Cliente HTTP nativo para a API do Docker Engine via Unix Socket (/var/run/docker.sock)
 * ou named pipe no Windows — ZERO dependências pesadas e ZERO shell-out.
 */
export class DockerEngineClient {
  constructor(private readonly socketPath: string) {}

  getSocketPath(): string {
    return this.socketPath;
  }

  hasSocketFile(): boolean {
    if (this.socketPath.startsWith('\\\\.\\pipe\\')) {
      return process.platform === 'win32';
    }
    try {
      return fs.existsSync(this.socketPath);
    } catch {
      return false;
    }
  }

  async requestJson<T = unknown>(options: DockerRequestOptions): Promise<T> {
    const { method = 'GET', path, body, timeoutMs = 15_000 } = options;
    const payload = body !== undefined ? JSON.stringify(body) : undefined;

    return new Promise<T>((resolve, reject) => {
      const req = http.request(
        {
          socketPath: this.socketPath,
          path,
          method,
          timeout: timeoutMs,
          headers: {
            Host: 'docker',
            Accept: 'application/json',
            ...(payload
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload),
                }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', (err) => {
            reject(new AppError(503, 'COMMAND_FAILED', `Erro ao ler resposta do Docker Engine: ${err.message}`));
          });
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8').trim();
            const status = res.statusCode ?? 500;

            if (status >= 200 && status < 300) {
              if (!raw) {
                resolve(undefined as T);
                return;
              }
              try {
                resolve(JSON.parse(raw) as T);
              } catch {
                resolve(raw as unknown as T);
              }
              return;
            }

            let errMsg = `Docker Engine retornou HTTP ${status}`;
            if (raw) {
              try {
                const parsed = JSON.parse(raw) as { message?: string };
                if (parsed.message) errMsg = parsed.message;
              } catch {
                errMsg = raw.slice(0, 300);
              }
            }

            if (status === 404) {
              reject(new NotFoundError(errMsg));
            } else if (status === 400 || status === 409) {
              reject(new ValidationError(errMsg));
            } else {
              reject(new AppError(status >= 400 && status < 600 ? status : 502, 'COMMAND_FAILED', errMsg));
            }
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new AppError(504, 'COMMAND_FAILED', 'Tempo limite excedido ao comunicar com Docker Engine.'));
      });
      req.on('error', (err) => {
        if (err instanceof AppError) {
          reject(err);
          return;
        }
        reject(
          new AppError(
            503,
            'COMMAND_FAILED',
            `Docker Engine inacessível em ${this.socketPath}: ${err.message}`,
          ),
        );
      });

      if (payload) req.write(payload);
      req.end();
    });
  }

  /**
   * Consome streams NDJSON (como POST /images/create?fromImage=...) até conclusão.
   */
  async requestStreamText(options: DockerRequestOptions): Promise<string> {
    const { method = 'POST', path, timeoutMs = 180_000 } = options;

    return new Promise<string>((resolve, reject) => {
      const req = http.request(
        {
          socketPath: this.socketPath,
          path,
          method,
          timeout: timeoutMs,
          headers: { Host: 'docker' },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('error', (err) => {
            reject(new AppError(503, 'COMMAND_FAILED', `Erro ao ler stream do Docker Engine: ${err.message}`));
          });
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            const status = res.statusCode ?? 500;
            if (status >= 200 && status < 300) {
              // Verifica erro embutido no stream NDJSON
              for (const line of raw.split(/\r?\n/)) {
                const t = line.trim();
                if (!t) continue;
                try {
                  const obj = JSON.parse(t) as { error?: string; errorDetail?: { message?: string } };
                  if (obj.error || obj.errorDetail?.message) {
                    reject(new ValidationError(obj.errorDetail?.message ?? obj.error ?? 'Erro no pull da imagem'));
                    return;
                  }
                } catch {
                  // ignore non-json line
                }
              }
              resolve(raw);
              return;
            }
            reject(new AppError(status, 'COMMAND_FAILED', raw.slice(0, 300) || `HTTP ${status}`));
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new AppError(504, 'COMMAND_FAILED', 'Timeout na operação streaming do Docker.'));
      });
      req.on('error', (err) => {
        if (err instanceof AppError) {
          reject(err);
          return;
        }
        reject(new AppError(503, 'COMMAND_FAILED', err.message));
      });
      req.end();
    });
  }

  /**
   * Lê snapshot limitado de logs de container (follow=0) para consulta e busca unificada.
   */
  async getContainerLogsSnapshot(
    containerId: string,
    tail = 200,
    sinceEpochSec?: number,
    timeoutMs = 8_000,
  ): Promise<Buffer> {
    const safeTail = Math.max(10, Math.min(500, tail));
    const sinceQuery =
      sinceEpochSec && Number.isFinite(sinceEpochSec) ? `&since=${Math.floor(sinceEpochSec)}` : '';
    const maxBytes = 1024 * 1024;

    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let total = 0;
      const req = http.request(
        {
          socketPath: this.socketPath,
          path: `/containers/${encodeURIComponent(containerId)}/logs?follow=0&stdout=1&stderr=1&timestamps=1&tail=${safeTail}${sinceQuery}`,
          method: 'GET',
          headers: { Host: 'docker' },
          timeout: timeoutMs,
        },
        (res: IncomingMessage) => {
          const status = res.statusCode ?? 500;
          res.on('data', (c: Buffer) => {
            if (total < maxBytes) {
              chunks.push(c.subarray(0, maxBytes - total));
              total += c.byteLength;
            }
          });
          res.on('error', (err) => reject(err));
          res.on('end', () => {
            const buf = Buffer.concat(chunks);
            if (status >= 200 && status < 300) {
              resolve(buf);
              return;
            }
            reject(new AppError(status, 'COMMAND_FAILED', buf.toString('utf8').slice(0, 200)));
          });
        },
      );
      req.on('timeout', () => {
        req.destroy(new AppError(504, 'COMMAND_FAILED', 'Timeout ao ler logs do container Docker.'));
      });
      req.on('error', (err) => {
        if (err instanceof AppError) {
          reject(err);
          return;
        }
        reject(new AppError(503, 'COMMAND_FAILED', `Docker indisponível: ${err.message}`));
      });
      req.end();
    });
  }

  /**
   * Abre stream contínuo de logs de container (GET /containers/{id}/logs?follow=1&stdout=1&stderr=1).
   */
  openLogsStream(
    containerId: string,
    tail: number,
    onChunk: (buf: Buffer) => void,
    onEnd: () => void,
    onError: (err: Error) => void,
  ): () => void {
    let finished = false;
    const finishOnce = (cb: () => void) => {
      if (finished) return;
      finished = true;
      cb();
    };

    const req = http.request(
      {
        socketPath: this.socketPath,
        path: `/containers/${encodeURIComponent(containerId)}/logs?follow=1&stdout=1&stderr=1&timestamps=1&tail=${tail}`,
        method: 'GET',
        headers: { Host: 'docker' },
      },
      (res: IncomingMessage) => {
        if ((res.statusCode ?? 500) >= 400) {
          const errs: Buffer[] = [];
          res.on('data', (c: Buffer) => errs.push(c));
          res.on('error', (err) => finishOnce(() => onError(err)));
          res.on('end', () =>
            finishOnce(() =>
              onError(new Error(Buffer.concat(errs).toString('utf8').trim() || `HTTP ${res.statusCode}`)),
            ),
          );
          return;
        }
        res.on('data', onChunk);
        res.on('end', () => finishOnce(onEnd));
        res.on('close', () => finishOnce(onEnd));
        res.on('error', (err) => finishOnce(() => onError(err)));
      },
    );

    req.on('error', (err) => finishOnce(() => onError(err)));
    req.end();

    return () => {
      finished = true;
      try {
        req.destroy();
      } catch {
        // noop
      }
    };
  }

  /**
   * Inicia sessão interativa de TTY Exec via HTTP Upgrade: tcp (Docker Hijack) sem usar shell no host.
   */
  async startExecHijack(
    execId: string,
    timeoutMs = 15_000,
  ): Promise<{ socket: Duplex; initialHead: Buffer }> {
    const payload = JSON.stringify({ Detach: false, Tty: true });

    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        req.destroy();
        reject(new AppError(504, 'COMMAND_FAILED', 'Tempo limite excedido ao abrir sessão exec no Docker.'));
      }, timeoutMs);
      timer.unref();

      const req = http.request({
        socketPath: this.socketPath,
        path: `/exec/${encodeURIComponent(execId)}/start`,
        method: 'POST',
        headers: {
          Host: 'docker',
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Connection: 'Upgrade',
          Upgrade: 'tcp',
        },
      });

      req.on('upgrade', (_res, socket, head) => {
        if (settled) {
          socket.destroy();
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve({ socket, initialHead: head });
      });

      req.on('response', (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new AppError(503, 'COMMAND_FAILED', err.message));
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(
            new AppError(
              res.statusCode ?? 500,
              'COMMAND_FAILED',
              Buffer.concat(chunks).toString('utf8').trim() || 'Docker recusou upgrade de exec TTY.',
            ),
          );
        });
      });

      req.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new AppError(503, 'COMMAND_FAILED', err.message));
      });
      req.write(payload);
      req.end();
    });
  }
}
