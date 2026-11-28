import { describe, expect, it } from 'vitest';
import { ForbiddenError, ValidationError } from '../errors/app-error.js';
import {
  assertNotSystemDockerNetwork,
  assertSafeComposeYaml,
  assertSafeDockerShell,
  assertValidDockerId,
  assertValidStackName,
  demuxDockerLogChunk,
  maskContainerEnv,
} from './docker-validators.js';

describe('Docker OWASP validators & helpers', () => {
  it('valida IDs de containers/redes/stacks e bloqueia path traversal', () => {
    expect(assertValidDockerId('a1b2c3d4e5f6', 'container')).toBe('a1b2c3d4e5f6');
    expect(() => assertValidDockerId('../containers/json', 'container')).toThrow(ValidationError);
    expect(assertValidStackName('meu-stack_01')).toBe('meu-stack_01');
    expect(() => assertValidStackName('../evil')).toThrow(ValidationError);
    expect(assertSafeDockerShell('bash')).toBe('bash');
    expect(() => assertSafeDockerShell('python3')).toThrow(ValidationError);
    expect(() => assertNotSystemDockerNetwork('bridge')).toThrow(ForbiddenError);
  });

  it('valida YAML Docker Compose sob JSON_SCHEMA e bloqueia tags perigosas', () => {
    const valid = `
services:
  web:
    image: nginx:alpine
  redis:
    image: redis:7-alpine
`;
    expect(assertSafeComposeYaml(valid).services).toEqual(['web', 'redis']);

    const evilTag = `
services:
  pwn:
    image: !!js/function 'function(){}'
`;
    expect(() => assertSafeComposeYaml(evilTag)).toThrow(ValidationError);
    expect(() => assertSafeComposeYaml('version: "3"\n')).toThrow(ValidationError);
  });

  it('mascara variáveis de ambiente sensíveis e demultiplexa frames Docker logs', () => {
    const masked = maskContainerEnv([
      'NODE_ENV=production',
      'DB_PASSWORD=supersecret',
      'JWT_SECRET=xyz123',
      'MONGODB_URI=mongodb+srv://user:pass@host',
    ]);
    expect(masked[0]).toEqual({ key: 'NODE_ENV', value: 'production', masked: false });
    expect(masked[1]).toEqual({ key: 'DB_PASSWORD', value: '••••••••', masked: true });
    expect(masked[2]).toEqual({ key: 'JWT_SECRET', value: '••••••••', masked: true });
    expect(masked[3]).toEqual({ key: 'MONGODB_URI', value: '••••••••', masked: true });

    const payload = Buffer.from('hello docker\n', 'utf8');
    const header = Buffer.alloc(8);
    header[0] = 1; // stdout
    header.writeUInt32BE(payload.length, 4);
    expect(demuxDockerLogChunk(Buffer.concat([header, payload]))).toBe('hello docker\n');
  });
});
