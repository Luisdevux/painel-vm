import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../domain/errors/app-error.js';
import { assertValidMongoUri, maskMongoUri } from './panel-database.service.js';

describe('PanelDatabaseService helpers', () => {
  it('valida URIs MongoDB padrão e SRV e mascara senhas corretamente', () => {
    const srv = assertValidMongoUri(
      'mongodb+srv://admin:minhaSenhaSecreta123@cluster0.abcd.mongodb.net/vmcontrol?retryWrites=true',
    );
    expect(srv.host).toBe('cluster0.abcd.mongodb.net');
    expect(srv.database).toBe('vmcontrol');

    const masked = maskMongoUri(srv.uri);
    expect(masked).toBe('mongodb+srv://admin:••••@cluster0.abcd.mongodb.net/vmcontrol');
    expect(masked).not.toContain('minhaSenhaSecreta123');

    const local = assertValidMongoUri('mongodb://10.43.78.22:27017/painel');
    expect(local.host).toBe('10.43.78.22:27017');
    expect(local.database).toBe('painel');
    expect(maskMongoUri(local.uri)).toBe('mongodb://10.43.78.22:27017/painel');
  });

  it('rejeita esquemas inválidos ou URIs malformadas', () => {
    expect(() => assertValidMongoUri('postgres://user:pass@host/db')).toThrow(ValidationError);
    expect(() => assertValidMongoUri('http://localhost:27017/db')).toThrow(ValidationError);
    expect(() => assertValidMongoUri('mongodb://host/db\nINJECT')).toThrow(ValidationError);
  });
});
