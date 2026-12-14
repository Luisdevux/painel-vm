import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../domain/errors/app-error.js';
import {
  encodeMimeHeaderUtf8,
  sanitizeHeaderValue,
  sendSmtpEmail,
} from './smtp.client.js';

describe('smtp.client — cliente SMTP nativo (node:net + node:tls)', () => {
  it('sanitiza headers contra CRLF injection e codifica UTF-8 em MIME Base64', () => {
    expect(sanitizeHeaderValue('Alerta\r\nBcc: evil@attacker.test')).toBe(
      'Alerta Bcc: evil@attacker.test',
    );
    expect(encodeMimeHeaderUtf8('Simple ASCII')).toBe('Simple ASCII');
    expect(encodeMimeHeaderUtf8('Alerta Crítico — Produção')).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
  });

  it('bloqueia hosts SSRF (localhost/IP privado/metadata) por padrão', async () => {
    await expect(
      sendSmtpEmail({
        host: '127.0.0.1',
        port: 25,
        from: 'bot@example.com',
        to: 'admin@example.com',
        subject: 'Teste',
        text: 'Olá',
      }),
    ).rejects.toThrow(ValidationError);
  });

  it('completa sessão SMTP com AUTH PLAIN, MAIL FROM, RCPT TO e DATA com dot-stuffing', async () => {
    const receivedCommands: string[] = [];
    let receivedData = '';
    let inData = false;

    const server = net.createServer((socket) => {
      socket.write('220 mock-smtp.local ESMTP Ready\r\n');
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (true) {
          const idx = buf.indexOf('\r\n');
          if (idx === -1) break;
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);

          if (inData) {
            if (line === '.') {
              inData = false;
              socket.write('250 2.0.0 OK queued\r\n');
            } else {
              receivedData += `${line}\n`;
            }
            continue;
          }

          receivedCommands.push(line);
          if (line.startsWith('EHLO')) {
            socket.write('250-mock-smtp.local\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (line.startsWith('AUTH PLAIN')) {
            socket.write('235 2.7.0 Authentication successful\r\n');
          } else if (line.startsWith('MAIL FROM:')) {
            socket.write('250 2.1.0 OK\r\n');
          } else if (line.startsWith('RCPT TO:')) {
            socket.write('250 2.1.5 OK\r\n');
          } else if (line === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
          } else if (line === 'QUIT') {
            socket.write('221 Bye\r\n');
            socket.end();
          }
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as net.AddressInfo;

    try {
      await sendSmtpEmail({
        host: '127.0.0.1',
        port: addr.port,
        secure: false,
        user: 'ops@example.com',
        pass: 'super-secret-pass',
        from: 'alertas@example.com',
        to: 'admin@example.com',
        subject: 'Alerta Crítico',
        text: 'Linha 1\n.Linha com ponto inicial\nFim',
        skipSsrfCheck: true,
      });

      expect(receivedCommands.some((c) => c.startsWith('AUTH PLAIN '))).toBe(true);
      expect(receivedCommands).toContain('MAIL FROM:<alertas@example.com>');
      expect(receivedCommands).toContain('RCPT TO:<admin@example.com>');
      expect(receivedData).toContain('..Linha com ponto inicial');
      expect(receivedData).toContain('X-Mailer: VMControl-v2');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
