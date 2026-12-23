import { describe, expect, it } from 'vitest';
import { parseAccessEmails } from './app-store';

describe('parseAccessEmails', () => {
  it('normaliza, remove duplicados e separa e-mails inválidos', () => {
    expect(
      parseAccessEmails('Admin@Example.com, admin@example.com; invalid@ ; ops@domain.org foo'),
    ).toEqual({
      emails: ['admin@example.com', 'ops@domain.org'],
      invalid: ['invalid@', 'foo'],
    });
  });

  it('retorna listas vazias para string em branco', () => {
    expect(parseAccessEmails('   , ; ')).toEqual({ emails: [], invalid: [] });
  });
});
