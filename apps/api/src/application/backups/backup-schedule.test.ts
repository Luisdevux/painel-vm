import { describe, expect, it } from 'vitest';
import { isBackupDue } from './backup-schedule.js';

describe('isBackupDue', () => {
  const base = {
    enabled: true,
    schedule: 'daily' as const,
    hourUtc: 3,
    lastRunAt: null,
    lastStatus: 'never' as const,
  };

  it('executa backup diário no horário mesmo após execução manual mais cedo', () => {
    const now = new Date('2026-12-19T03:05:00Z');
    expect(isBackupDue({ ...base, lastRunAt: '2026-12-19T01:00:00Z' }, now)).toBe(true);
    expect(isBackupDue({ ...base, lastRunAt: '2026-12-19T03:01:00Z' }, now)).toBe(false);
  });

  it('aguarda o próximo horário para política recém-criada', () => {
    expect(isBackupDue(base, new Date('2026-12-19T12:00:00Z'))).toBe(false);
    expect(isBackupDue(base, new Date('2026-12-19T03:10:00Z'))).toBe(true);
  });

  it('recupera execução perdida e respeita intervalo de every6h', () => {
    expect(
      isBackupDue({ ...base, lastRunAt: '2026-12-18T03:01:00Z' }, new Date('2026-12-19T10:00:00Z')),
    ).toBe(true);
    expect(
      isBackupDue(
        { ...base, schedule: 'every6h', lastRunAt: '2026-12-19T04:00:00Z' },
        new Date('2026-12-19T10:00:00Z'),
      ),
    ).toBe(true);
  });

  it('tenta novamente após erro dentro da janela de 6h', () => {
    expect(
      isBackupDue(
        { ...base, lastRunAt: '2026-12-19T03:01:00Z', lastStatus: 'error' },
        new Date('2026-12-19T04:05:00Z'),
      ),
    ).toBe(true);
    expect(
      isBackupDue(
        { ...base, lastRunAt: '2026-12-19T03:01:00Z', lastStatus: 'error' },
        new Date('2026-12-19T03:20:00Z'),
      ),
    ).toBe(false);
  });
});
