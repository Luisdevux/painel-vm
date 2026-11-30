import { describe, expect, it } from 'vitest';
import { parseProcDiskstats } from './proc-reader.js';

describe('parseProcDiskstats', () => {
  it('agrega apenas discos inteiros e ignora partições e loop devices', () => {
    const sample = [
      '   7       0 loop0 98865 0 526270 2620 0 0 0 0 0 2626 2620 0 0 0 0 0 0',
      '   8       0 sda 1000 10 20000 500 2000 20 40000 800 0 900 1300 0 0 0 0 0 0',
      '   8       1 sda1 950 10 19000 480 1900 20 39000 790 0 880 1270 0 0 0 0 0 0',
      ' 259       0 nvme0n1 500 0 10000 100 300 0 6000 200 0 150 300 0 0 0 0 0 0',
      ' 259       1 nvme0n1p1 490 0 9900 95 290 0 5900 195 0 140 290 0 0 0 0 0 0',
    ].join('\n');

    const totals = parseProcDiskstats(sample);
    expect(totals).toEqual({
      readsCompleted: 1500,
      sectorsRead: 30000,
      writesCompleted: 2300,
      sectorsWritten: 46000,
      ioTimeMs: 1050,
    });
  });
});
