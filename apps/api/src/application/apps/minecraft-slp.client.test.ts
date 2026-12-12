import net from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  decodeVarInt,
  encodeVarInt,
  extractMotdFromDescription,
  pingMinecraftServer,
} from './minecraft-slp.client.js';

function pack(id: number, payload: Buffer): Buffer {
  const body = Buffer.concat([encodeVarInt(id), payload]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

describe('minecraft-slp.client', () => {
  it('codifica e decodifica VarInt corretamente', () => {
    for (const value of [0, 1, 127, 128, 763, 25565, 2097151]) {
      const encoded = encodeVarInt(value);
      const decoded = decodeVarInt(encoded, 0);
      expect(decoded?.value).toBe(value);
      expect(decoded?.bytesRead).toBe(encoded.length);
    }
  });

  it('extrai MOTD de chat component JSON com cores e formatação §', () => {
    const motd = extractMotdFromDescription({
      text: '',
      extra: [
        { text: 'Valley', color: 'gold', bold: true },
        { text: ' SMP', color: 'aqua' },
      ],
    });
    expect(motd.motdRaw).toBe('§6§lValley§b SMP');
    expect(motd.motdPlain).toBe('Valley SMP');
  });

  it('completa handshake SLP + status JSON + ping/pong contra servidor TCP mock', async () => {
    const server = net.createServer((socket) => {
      let buf = Buffer.alloc(0);
      let stage = 0;
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length > 0) {
          const lenVar = decodeVarInt(buf, 0);
          if (!lenVar || buf.length < lenVar.bytesRead + lenVar.value) return;
          const body = buf.subarray(lenVar.bytesRead, lenVar.bytesRead + lenVar.value);
          buf = buf.subarray(lenVar.bytesRead + lenVar.value);
          const idVar = decodeVarInt(body, 0);
          if (!idVar) return;

          if (stage === 0 && idVar.value === 0x00) {
            stage = 1; // handshake recebido
          } else if (stage === 1 && idVar.value === 0x00) {
            stage = 2; // status request -> responde JSON
            const json = JSON.stringify({
              version: { name: 'Forge 1.20.1', protocol: 763 },
              players: {
                max: 20,
                online: 2,
                sample: [
                  { name: 'Luis', id: '00000000-0000-0000-0000-000000000001' },
                  { name: 'Igor', id: '00000000-0000-0000-0000-000000000002' },
                ],
              },
              description: { text: 'Servidor ', color: 'green', extra: [{ text: 'Teste', bold: true }] },
            });
            const strBuf = Buffer.from(json, 'utf8');
            socket.write(pack(0x00, Buffer.concat([encodeVarInt(strBuf.length), strBuf])));
          } else if (stage === 2 && idVar.value === 0x01) {
            const payload = body.subarray(idVar.bytesRead);
            socket.write(pack(0x01, payload));
            socket.end();
          }
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Endereço inválido');

    try {
      const res = await pingMinecraftServer('127.0.0.1', addr.port, 2000);
      expect(res.online).toBe(true);
      expect(res.versionName).toBe('Forge 1.20.1');
      expect(res.playersOnline).toBe(2);
      expect(res.playersMax).toBe(20);
      expect(res.playersSample.map((p) => p.name)).toEqual(['Luis', 'Igor']);
      expect(res.motdPlain).toBe('Servidor Teste');
      expect(res.latencyMs).toBeGreaterThanOrEqual(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
