import { describe, expect, it } from 'vitest';
import { ValidationError } from '../errors/app-error.js';
import {
  assertSafeAptPackageName,
  assertSafeCronCommand,
  assertSafeCronSchedule,
  assertSafeIpOrCidr,
  assertSafeNetworkTarget,
  assertSafePid,
  assertSafeSshPublicKey,
  assertSafeSystemdUnit,
  assertSafeUfwPort,
} from './host-validators.js';

describe('Host security validators', () => {
  it('valida nomes de units systemd e bloqueia injeções/flags', () => {
    expect(assertSafeSystemdUnit('k3s.service')).toBe('k3s.service');
    expect(assertSafeSystemdUnit('getty@tty1.service')).toBe('getty@tty1.service');
    expect(() => assertSafeSystemdUnit('--force')).toThrow(ValidationError);
    expect(() => assertSafeSystemdUnit('k3s; rm -rf /')).toThrow(ValidationError);
  });

  it('protege PID 1 e o próprio PID do painel', () => {
    expect(assertSafePid(1234, 9999)).toBe(1234);
    expect(() => assertSafePid(1, 9999)).toThrow(ValidationError);
    expect(() => assertSafePid(9999, 9999)).toThrow(ValidationError);
  });

  it('valida expressões cron e bloqueia quebras de linha em comandos', () => {
    expect(assertSafeCronSchedule('0 */6 * * *')).toBe('0 */6 * * *');
    expect(assertSafeCronSchedule('@daily')).toBe('@daily');
    expect(() => assertSafeCronSchedule('* * *')).toThrow(ValidationError);
    expect(() => assertSafeCronCommand('echo ok\n* * * * * evil')).toThrow(ValidationError);
  });

  it('valida alvos de rede, portas UFW e chaves públicas SSH', () => {
    expect(assertSafeNetworkTarget('1.1.1.1')).toBe('1.1.1.1');
    expect(assertSafeNetworkTarget('luisfelipe.dpdns.org')).toBe('luisfelipe.dpdns.org');
    expect(() => assertSafeNetworkTarget('-c 1 127.0.0.1')).toThrow(ValidationError);

    expect(assertSafeUfwPort('25565')).toBe('25565');
    expect(assertSafeUfwPort('8000:8010')).toBe('8000:8010');
    expect(() => assertSafeUfwPort('99999')).toThrow(ValidationError);

    const validKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl luis@vm';
    expect(assertSafeSshPublicKey(validKey)).toBe(validKey);
    expect(() => assertSafeSshPublicKey('not-a-key')).toThrow(ValidationError);
  });

  it('valida IP/CIDR e protege pacotes críticos contra remoção no APT', () => {
    expect(assertSafeIpOrCidr('192.168.1.10')).toBe('192.168.1.10');
    expect(assertSafeIpOrCidr('10.0.0.0/24')).toBe('10.0.0.0/24');
    expect(() => assertSafeIpOrCidr('10.0.0.0/99')).toThrow(ValidationError);
    expect(() => assertSafeIpOrCidr('invalid')).toThrow(ValidationError);

    expect(assertSafeAptPackageName('htop', 'install')).toBe('htop');
    expect(assertSafeAptPackageName('fail2ban', 'remove')).toBe('fail2ban');
    expect(() => assertSafeAptPackageName('openssh-server', 'remove')).toThrow(ValidationError);
    expect(() => assertSafeAptPackageName('htop; rm -rf /', 'install')).toThrow(ValidationError);
  });
});
