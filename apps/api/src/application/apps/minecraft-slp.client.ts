import net from 'node:net';

const MAX_SLP_PACKET_BYTES = 512 * 1024;
const PROTOCOL_VERSION = 763; // 1.20.1 (compatível com 1.7+ para status query)

const NAMED_COLORS: Record<string, string> = {
  black: '0',
  dark_blue: '1',
  dark_green: '2',
  dark_aqua: '3',
  dark_red: '4',
  dark_purple: '5',
  gold: '6',
  gray: '7',
  dark_gray: '8',
  blue: '9',
  green: 'a',
  aqua: 'b',
  red: 'c',
  light_purple: 'd',
  yellow: 'e',
  white: 'f',
};

export interface SlpPingResult {
  online: boolean;
  host: string;
  port: number;
  latencyMs: number | null;
  versionName: string | null;
  protocol: number | null;
  motdRaw: string;
  motdPlain: string;
  playersOnline: number;
  playersMax: number;
  playersSample: Array<{ name: string; id: string }>;
  hasFavicon: boolean;
  error: string | null;
}

export function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let temp = v & 0x7f;
    v >>>= 7;
    if (v !== 0) temp |= 0x80;
    bytes.push(temp);
  } while (v !== 0);
  return Buffer.from(bytes);
}

export function decodeVarInt(buf: Buffer, offset = 0): { value: number; bytesRead: number } | null {
  let numRead = 0;
  let result = 0;
  while (true) {
    if (offset + numRead >= buf.length) return null;
    const read = buf[offset + numRead]!;
    const value = read & 0x7f;
    result |= value << (7 * numRead);
    numRead += 1;
    if (numRead > 5) {
      throw new Error('VarInt muito grande no protocolo SLP.');
    }
    if ((read & 0x80) === 0) break;
  }
  return { value: result, bytesRead: numRead };
}

function packPacket(packetId: number, payload: Buffer): Buffer {
  const idBuf = encodeVarInt(packetId);
  const body = Buffer.concat([idBuf, payload]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

function encodeString(str: string): Buffer {
  const utf8 = Buffer.from(str, 'utf8');
  return Buffer.concat([encodeVarInt(utf8.length), utf8]);
}

function flattenChatComponent(node: unknown): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(flattenChatComponent).join('');
  if (!node || typeof node !== 'object') return '';

  const obj = node as Record<string, unknown>;
  let prefix = '';
  if (typeof obj.color === 'string') {
    const code = NAMED_COLORS[obj.color.toLowerCase()];
    if (code) prefix += `§${code}`;
  }
  if (obj.bold === true) prefix += '§l';
  if (obj.italic === true) prefix += '§o';
  if (obj.underlined === true) prefix += '§n';
  if (obj.strikethrough === true) prefix += '§m';
  if (obj.obfuscated === true) prefix += '§k';

  const text = typeof obj.text === 'string' ? obj.text : '';
  const extra = Array.isArray(obj.extra) ? obj.extra.map(flattenChatComponent).join('') : '';
  return `${prefix}${text}${extra}`;
}

export function extractMotdFromDescription(description: unknown): {
  motdRaw: string;
  motdPlain: string;
} {
  const raw = flattenChatComponent(description).replace(/\\u00a7/gi, '§');
  const plain = raw.replace(/§[0-9a-fk-orx]/gi, '').trim();
  return { motdRaw: raw, motdPlain: plain };
}

/**
 * Executa um Minecraft Server List Ping (SLP 1.7+) via TCP puro (zero dependências externas).
 */
export async function pingMinecraftServer(
  host: string,
  port = 25565,
  timeoutMs = 3000,
): Promise<SlpPingResult> {
  return new Promise<SlpPingResult>((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    let buffer = Buffer.alloc(0);
    let stage: 'status' | 'ping' = 'status';
    let pingSentAt = 0;
    let parsedStatus: {
      version?: { name?: string; protocol?: number };
      players?: { max?: number; online?: number; sample?: Array<{ name?: string; id?: string }> };
      description?: unknown;
      favicon?: string;
    } | null = null;

    const finish = (result: SlpPingResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    const fail = (error: string) =>
      finish({
        online: false,
        host,
        port,
        latencyMs: null,
        versionName: null,
        protocol: null,
        motdRaw: '',
        motdPlain: '',
        playersOnline: 0,
        playersMax: 0,
        playersSample: [],
        hasFavicon: false,
        error,
      });

    socket.setTimeout(timeoutMs);

    const finishFromParsedStatus = () => {
      if (!parsedStatus) return false;
      const motd = extractMotdFromDescription(parsedStatus.description);
      finish({
        online: true,
        host,
        port,
        latencyMs: null,
        versionName: parsedStatus.version?.name ?? null,
        protocol: typeof parsedStatus.version?.protocol === 'number' ? parsedStatus.version.protocol : null,
        motdRaw: motd.motdRaw,
        motdPlain: motd.motdPlain,
        playersOnline: parsedStatus.players?.online ?? 0,
        playersMax: parsedStatus.players?.max ?? 0,
        playersSample: (parsedStatus.players?.sample ?? [])
          .filter((p): p is { name: string; id: string } => typeof p?.name === 'string')
          .map((p) => ({ name: p.name, id: typeof p.id === 'string' ? p.id : '' })),
        hasFavicon: typeof parsedStatus.favicon === 'string' && parsedStatus.favicon.startsWith('data:image/png'),
        error: null,
      });
      return true;
    };

    socket.on('timeout', () => {
      if (!finishFromParsedStatus()) {
        fail('Timeout ao consultar servidor Minecraft (SLP).');
      }
    });
    socket.on('error', (err) => fail(err.message || 'Falha de conexão TCP com o servidor Minecraft.'));
    socket.on('close', () => {
      if (!settled && !finishFromParsedStatus()) {
        fail('Conexão encerrada antes da resposta SLP.');
      }
    });

    socket.connect(port, host, () => {
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(port, 0);
      const handshakePayload = Buffer.concat([
        encodeVarInt(PROTOCOL_VERSION),
        encodeString(host),
        portBuf,
        encodeVarInt(1), // next state = status
      ]);
      const handshake = packPacket(0x00, handshakePayload);
      const statusRequest = packPacket(0x00, Buffer.alloc(0));
      socket.write(Buffer.concat([handshake, statusRequest]));
    });

    socket.on('data', (chunk: Buffer) => {
      if (settled) return;
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > MAX_SLP_PACKET_BYTES) {
        fail('Resposta SLP excede o limite de segurança (512 KiB).');
        return;
      }

      try {
        while (buffer.length > 0) {
          const lenVar = decodeVarInt(buffer, 0);
          if (!lenVar) return;
          const totalPacketLen = lenVar.bytesRead + lenVar.value;
          if (lenVar.value > MAX_SLP_PACKET_BYTES) {
            fail('Pacote SLP excede o limite de segurança.');
            return;
          }
          if (buffer.length < totalPacketLen) return;

          const packetBody = buffer.subarray(lenVar.bytesRead, totalPacketLen);
          buffer = buffer.subarray(totalPacketLen);

          const idVar = decodeVarInt(packetBody, 0);
          if (!idVar) {
            fail('Pacote SLP sem ID.');
            return;
          }

          if (stage === 'status' && idVar.value === 0x00) {
            const strLenVar = decodeVarInt(packetBody, idVar.bytesRead);
            if (!strLenVar) {
              fail('String JSON malformada na resposta SLP.');
              return;
            }
            const jsonStart = idVar.bytesRead + strLenVar.bytesRead;
            const jsonRaw = packetBody.subarray(jsonStart, jsonStart + strLenVar.value).toString('utf8');
            parsedStatus = JSON.parse(jsonRaw) as typeof parsedStatus;

            // Envia Ping (0x01) para medir RTT real
            stage = 'ping';
            pingSentAt = Date.now();
            const pingPayload = Buffer.alloc(8);
            pingPayload.writeBigInt64BE(BigInt(pingSentAt), 0);
            socket.write(packPacket(0x01, pingPayload));
          } else if (stage === 'ping' && idVar.value === 0x01 && parsedStatus) {
            const latencyMs = Math.max(1, Date.now() - pingSentAt);
            const motd = extractMotdFromDescription(parsedStatus.description);
            finish({
              online: true,
              host,
              port,
              latencyMs,
              versionName: parsedStatus.version?.name ?? null,
              protocol:
                typeof parsedStatus.version?.protocol === 'number' ? parsedStatus.version.protocol : null,
              motdRaw: motd.motdRaw,
              motdPlain: motd.motdPlain,
              playersOnline: parsedStatus.players?.online ?? 0,
              playersMax: parsedStatus.players?.max ?? 0,
              playersSample: (parsedStatus.players?.sample ?? [])
                .filter((p): p is { name: string; id: string } => typeof p?.name === 'string')
                .map((p) => ({ name: p.name, id: typeof p.id === 'string' ? p.id : '' })),
              hasFavicon:
                typeof parsedStatus.favicon === 'string' && parsedStatus.favicon.startsWith('data:image/png'),
              error: null,
            });
            return;
          }
        }
      } catch (err) {
        fail(err instanceof Error ? err.message : 'Erro ao decodificar resposta SLP.');
      }
    });
  });
}
