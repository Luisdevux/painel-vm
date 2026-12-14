import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';
import { ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeResolvedUrl } from '../../domain/policies/url-policy.js';

export interface SmtpSendOptions {
  host: string;
  port: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from: string;
  to: string;
  subject: string;
  text: string;
  timeoutMs?: number;
  /** Apenas para testes locais com servidor SMTP mockado em loopback. */
  skipSsrfCheck?: boolean;
}

const SMTP_HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,198}[a-zA-Z0-9]$/;

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function encodeMimeHeaderUtf8(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

export function assertValidSmtpHost(host: string): string {
  const clean = host.trim().toLowerCase();
  if (!clean || !SMTP_HOST_RE.test(clean)) {
    throw new ValidationError('Host SMTP inválido.');
  }
  return clean;
}

function dotStuffBody(text: string): string {
  const normalized = text.replace(/\r?\n/g, '\r\n');
  return normalized
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n');
}

class SmtpSocketReader {
  private buffer = '';
  private queue: Array<{
    resolve: (res: { code: number; lines: string[] }) => void;
    reject: (err: Error) => void;
  }> = [];
  private closedError: Error | null = null;

  constructor(private socket: net.Socket | tls.TLSSocket) {
    this.attach(socket);
  }

  replaceSocket(nextSocket: tls.TLSSocket): void {
    this.socket.removeAllListeners('data');
    this.socket.removeAllListeners('error');
    this.socket.removeAllListeners('close');
    this.socket = nextSocket;
    this.buffer = '';
    this.attach(nextSocket);
  }

  private attach(sock: net.Socket | tls.TLSSocket): void {
    sock.on('data', (chunk: Buffer | string) => {
      this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      this.drainResponses();
    });
    sock.on('error', (err: Error) => {
      this.failAll(err);
    });
    sock.on('close', () => {
      this.failAll(new Error('Conexão SMTP encerrada pelo servidor.'));
    });
  }

  private failAll(err: Error): void {
    if (!this.closedError) this.closedError = err;
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(err);
    }
  }

  private drainResponses(): void {
    while (this.queue.length > 0) {
      const lines = this.buffer.split('\r\n');
      if (lines.length < 2) return;
      const collected: string[] = [];
      let consumed = 0;
      let complete = false;
      let code = 0;

      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i]!;
        consumed += line.length + 2;
        collected.push(line);
        const m = /^(\d{3})([ -])/.exec(line);
        if (m) {
          code = Number(m[1]);
          if (m[2] === ' ') {
            complete = true;
            break;
          }
        }
      }

      if (!complete) return;
      this.buffer = this.buffer.slice(consumed);
      this.queue.shift()!.resolve({ code, lines: collected });
    }
  }

  readResponse(): Promise<{ code: number; lines: string[] }> {
    return new Promise((resolve, reject) => {
      if (this.closedError) {
        reject(this.closedError);
        return;
      }
      this.queue.push({ resolve, reject });
      this.drainResponses();
    });
  }

  async command(line: string, expectedCodes: number[], redactInError = false): Promise<{ code: number; lines: string[] }> {
    await new Promise<void>((resolve, reject) => {
      this.socket.write(`${line}\r\n`, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    const res = await this.readResponse();
    if (!expectedCodes.includes(res.code)) {
      const safeCmd = redactInError ? '[AUTH]' : line.slice(0, 48);
      const summary = res.lines[res.lines.length - 1] ?? `HTTP/SMTP ${res.code}`;
      throw new Error(`SMTP rejeitou ${safeCmd} (${res.code}): ${summary.slice(0, 140)}`);
    }
    return res;
  }
}

/**
 * Cliente SMTP minimalista 100% nativo (node:net + node:tls, zero dependências externas).
 * Suporta TLS implícito (porta 465), STARTTLS (porta 587), AUTH PLAIN e AUTH LOGIN,
 * com validação anti-SSRF via resolução DNS e timeout rígido.
 */
export async function sendSmtpEmail(opts: SmtpSendOptions): Promise<void> {
  const host = opts.skipSsrfCheck ? opts.host.trim() : assertValidSmtpHost(opts.host);
  const port = Math.round(opts.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ValidationError('Porta SMTP inválida.');
  }

  if (!opts.skipSsrfCheck) {
    await assertSafeResolvedUrl(`https://${host}:${port}`, { blockPrivateNetworks: true });
  }

  const fromAddr = sanitizeHeaderValue(opts.from);
  const toAddr = sanitizeHeaderValue(opts.to);
  if (!fromAddr.includes('@') || !toAddr.includes('@')) {
    throw new ValidationError('Endereços SMTP From/To inválidos.');
  }
  if (/[<>]/.test(fromAddr) || /[<>]/.test(toAddr)) {
    throw new ValidationError('Informe apenas o endereço de e-mail puro em From/To (sem <>).');
  }

  const timeoutMs = opts.timeoutMs ?? 12_000;
  const implicitTls = opts.secure ?? port === 465;

  let socket: net.Socket | tls.TLSSocket = implicitTls
    ? tls.connect({ host, port, servername: host, rejectUnauthorized: true })
    : net.connect({ host, port });

  let timer: NodeJS.Timeout | null = null;

  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => {
        socket.destroy(new Error(`Timeout ao conectar ao servidor SMTP ${host}:${port} (${timeoutMs}ms).`));
      }, timeoutMs);
      timer.unref?.();

      const connectEvent = implicitTls ? 'secureConnect' : 'connect';
      socket.once(connectEvent, () => resolve());
      socket.once('error', (err) => reject(err));
    });

    const reader = new SmtpSocketReader(socket);
    const greeting = await reader.readResponse();
    if (greeting.code !== 220) {
      throw new Error(`Servidor SMTP respondeu código inesperado na saudação (${greeting.code}).`);
    }

    const ehloHost = os.hostname().replace(/[^a-zA-Z0-9.-]/g, '') || 'vmcontrol.local';
    let ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);

    const supportsStartTls = ehlo.lines.some((l) => /\bSTARTTLS\b/i.test(l));
    if (!implicitTls && supportsStartTls) {
      await reader.command('STARTTLS', [220]);
      const upgraded = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const tlsSock = tls.connect({
          socket,
          servername: host,
          rejectUnauthorized: true,
        });
        tlsSock.once('secureConnect', () => resolve(tlsSock));
        tlsSock.once('error', (err) => reject(err));
      });
      socket = upgraded;
      reader.replaceSocket(upgraded);
      ehlo = await reader.command(`EHLO ${ehloHost}`, [250]);
    }

    if (opts.user && opts.pass) {
      const authLine = ehlo.lines.find((l) => /\bAUTH\b/i.test(l)) ?? '';
      if (/\bPLAIN\b/i.test(authLine) || !/\bLOGIN\b/i.test(authLine)) {
        const token = Buffer.from(`\u0000${opts.user}\u0000${opts.pass}`, 'utf8').toString('base64');
        await reader.command(`AUTH PLAIN ${token}`, [235], true);
      } else {
        await reader.command('AUTH LOGIN', [334], true);
        await reader.command(Buffer.from(opts.user, 'utf8').toString('base64'), [334], true);
        await reader.command(Buffer.from(opts.pass, 'utf8').toString('base64'), [235], true);
      }
    }

    await reader.command(`MAIL FROM:<${fromAddr}>`, [250]);
    await reader.command(`RCPT TO:<${toAddr}>`, [250, 251]);
    await reader.command('DATA', [354]);

    const headers = [
      `From: VM Control v2 <${fromAddr}>`,
      `To: <${toAddr}>`,
      `Subject: ${encodeMimeHeaderUtf8(opts.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2, 10)}@${ehloHost}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      'X-Mailer: VMControl-v2',
    ];
    const messagePayload = `${headers.join('\r\n')}\r\n\r\n${dotStuffBody(opts.text)}\r\n.`;
    await reader.command(messagePayload, [250]);
    await reader.command('QUIT', [221]).catch(() => undefined);
  } finally {
    if (timer) clearTimeout(timer);
    if (!socket.destroyed) socket.destroy();
  }
}
