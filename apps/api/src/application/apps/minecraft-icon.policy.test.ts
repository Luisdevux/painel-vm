import { describe, expect, it } from 'vitest';
import {
  validateMinecraftServerIconBase64,
  validateMinecraftServerIconBuffer,
} from './minecraft-icon.policy.js';

function makeFakePng(width: number, height: number, extraBytes = 0): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const crc = Buffer.alloc(4);
  const extra = extraBytes > 0 ? Buffer.alloc(extraBytes) : Buffer.alloc(0);
  return Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, crc, extra]);
}

describe('minecraft-icon.policy', () => {
  it('aceita PNG válido 64x64 em buffer e data URL base64', () => {
    const valid = makeFakePng(64, 64);
    const res = validateMinecraftServerIconBuffer(valid);
    expect(res.width).toBe(64);
    expect(res.height).toBe(64);
    expect(res.sizeBytes).toBe(valid.length);

    const dataUrl = `data:image/png;base64,${valid.toString('base64')}`;
    const res2 = validateMinecraftServerIconBase64(dataUrl);
    expect(res2.width).toBe(64);
    expect(res2.height).toBe(64);
  });

  it('rejeita dimensões diferentes de 64x64', () => {
    expect(() => validateMinecraftServerIconBuffer(makeFakePng(128, 128))).toThrow(/64×64/);
    expect(() => validateMinecraftServerIconBuffer(makeFakePng(32, 64))).toThrow(/64×64/);
  });

  it('rejeita arquivos não PNG e payloads acima de 64 KiB', () => {
    expect(() =>
      validateMinecraftServerIconBuffer(Buffer.from('JPEG-FAKE-HEADER-NOT-PNG-DATA-12345')),
    ).toThrow(/PNG válido/);
    expect(() => validateMinecraftServerIconBuffer(makeFakePng(64, 64, 70 * 1024))).toThrow(/64 KiB/);
    expect(() => validateMinecraftServerIconBase64('data:image/jpeg;base64,AAAA')).toThrow(/PNG/);
  });
});
