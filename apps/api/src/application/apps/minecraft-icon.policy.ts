import { ValidationError } from '../../domain/errors/app-error.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const IHDR_CHUNK = Buffer.from('IHDR', 'ascii');
export const MAX_MINECRAFT_ICON_BYTES = 64 * 1024; // 64 KiB
export const REQUIRED_ICON_WIDTH = 64;
export const REQUIRED_ICON_HEIGHT = 64;

export interface ValidatedMinecraftIcon {
  buffer: Buffer;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Decodifica base64 (com ou sem data URL prefix) e valida estritamente o formato PNG 64×64
 * exigido pelo servidor Minecraft (`server-icon.png`).
 */
export function validateMinecraftServerIconBase64(rawInput: string): ValidatedMinecraftIcon {
  const trimmed = rawInput.trim();
  const base64Body = trimmed.startsWith('data:')
    ? (() => {
        const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
        if (!match?.[1]) {
          throw new ValidationError('Formato inválido: envie uma imagem PNG codificada em base64.');
        }
        return match[1].replace(/\s+/g, '');
      })()
    : trimmed.replace(/\s+/g, '');

  if (!base64Body || !/^[A-Za-z0-9+/]+=*$/.test(base64Body)) {
    throw new ValidationError('Conteúdo base64 do ícone é inválido.');
  }

  const buffer = Buffer.from(base64Body, 'base64');
  return validateMinecraftServerIconBuffer(buffer);
}

export function validateMinecraftServerIconBuffer(buffer: Buffer): ValidatedMinecraftIcon {
  if (buffer.length < 24) {
    throw new ValidationError('Arquivo PNG muito pequeno ou corrompido.');
  }
  if (buffer.length > MAX_MINECRAFT_ICON_BYTES) {
    throw new ValidationError(
      `Ícone excede o limite de 64 KiB (${Math.ceil(buffer.length / 1024)} KiB). Comprima ou reduza a imagem.`,
    );
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new ValidationError('O arquivo enviado não é um PNG válido (magic bytes inválidos).');
  }
  if (!buffer.subarray(12, 16).equals(IHDR_CHUNK)) {
    throw new ValidationError('Cabeçalho PNG (IHDR) ausente ou corrompido.');
  }

  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width !== REQUIRED_ICON_WIDTH || height !== REQUIRED_ICON_HEIGHT) {
    throw new ValidationError(
      `O Minecraft exige exatamente ${REQUIRED_ICON_WIDTH}×${REQUIRED_ICON_HEIGHT} pixels (recebido: ${width}×${height}).`,
    );
  }

  return {
    buffer,
    width,
    height,
    sizeBytes: buffer.length,
  };
}
