import { describe, expect, it } from 'vitest';
import { CommandDeniedError } from '../errors/app-error.js';
import { assertCommandAllowed } from './command-allowlist.js';

describe('CommandAllowlist', () => {
  it('autoriza binário permitido sem sudo', () => {
    expect(() => assertCommandAllowed('df', ['-B1', '/'], false)).not.toThrow();
  });

  it('autoriza binário com permissão sudo quando marcado na regra', () => {
    expect(() => assertCommandAllowed('systemctl', ['status', 'k3s'], true)).not.toThrow();
  });

  it('bloqueia binários arbitrários fora da allowlist', () => {
    expect(() => assertCommandAllowed('bash', ['-c', 'id'], false)).toThrow(CommandDeniedError);
    expect(() => assertCommandAllowed('rm', ['-rf', '/'], false)).toThrow(CommandDeniedError);
  });

  it('bloqueia caminhos absolutos no nome do binário', () => {
    expect(() => assertCommandAllowed('/usr/bin/systemctl', ['status'], false)).toThrow(
      CommandDeniedError,
    );
  });

  it('bloqueia sudo em binários que não permitem elevação', () => {
    expect(() => assertCommandAllowed('df', ['-h'], true)).toThrow(CommandDeniedError);
  });

  it('bloqueia argumentos contendo byte nulo', () => {
    expect(() => assertCommandAllowed('systemctl', ['status\0evil'], false)).toThrow(
      CommandDeniedError,
    );
  });
});
