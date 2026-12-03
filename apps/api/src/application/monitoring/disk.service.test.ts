import { describe, expect, it } from 'vitest';
import { parseCrictlImagesOutput, parseDfOutput, parseHumanSizeToBytes } from './disk.service.js';

describe('DiskService parsers', () => {
  it('faz parse de df -B1 -P filtrando pseudo-filesystems', () => {
    const sample = [
      'Filesystem     1024-blocks      Used Available Capacity Mounted on',
      'tmpfs           2400000000   1000000 2399000000       1% /run',
      '/dev/sda1     207232106496 44023414784 163208691712 22% /',
      '/dev/sda15       109422592   6422528  103000064       6% /boot/efi',
    ].join('\n');

    const mounts = parseDfOutput(sample);
    expect(mounts).toHaveLength(2);
    expect(mounts[0]).toMatchObject({ filesystem: '/dev/sda1', mount: '/' });
    expect(mounts[0]!.usedPercent).toBeGreaterThan(20);
  });

  it('faz parse de crictl images ordenando por tamanho e detectando dangling', () => {
    const sample = [
      'IMAGE                                   TAG      IMAGE ID      SIZE',
      'docker.io/library/mongo                 8        abc123456789  312MB',
      'docker.io/itzg/minecraft-server         java17   def987654321  1.2GB',
      'docker.io/luisdev18/rotardv-api         <none>   999888777666  185MB',
    ].join('\n');

    const images = parseCrictlImagesOutput(sample);
    expect(images).toHaveLength(3);
    expect(images[0]!.repo).toBe('docker.io/itzg/minecraft-server');
    expect(images[2]!.dangling).toBe(true);
    expect(parseHumanSizeToBytes('1.5GB')).toBeGreaterThan(1_500_000_000);
    expect(parseHumanSizeToBytes('512KiB')).toBe(512 * 1024);
    expect(parseHumanSizeToBytes('1TiB')).toBe(1024 ** 4);
    expect(parseHumanSizeToBytes('480.5M')).toBe(Math.round(480.5 * 1024 ** 2));
    expect(parseHumanSizeToBytes('1.5G')).toBe(Math.round(1.5 * 1024 ** 3));
  });
});
