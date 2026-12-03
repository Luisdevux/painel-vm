import net from 'node:net';
import { ValidationError } from '../errors/app-error.js';

const SYSTEMD_UNIT_RE = /^[a-zA-Z0-9@_.-]{1,128}$/;
const CRON_MACRO_RE = /^@(reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)$/;
const CRON_FIELD_RE = /^[0-9*,/-]+$/;
const HOSTNAME_OR_IP_RE = /^[a-zA-Z0-9.:-]{1,253}$/;
const UFW_PORT_RE = /^(\d{1,5})(:(\d{1,5}))?$/;
const IP_OR_CIDR_RE = /^([0-9a-fA-F:.]+)(\/(\d{1,3}))?$/;
const APT_PACKAGE_RE = /^[a-z0-9][a-z0-9+.-]{0,127}$/;
const PROTECTED_APT_PACKAGES = new Set([
  'openssh-server',
  'openssh-client',
  'systemd',
  'sudo',
  'libc6',
  'apt',
  'dpkg',
  'bash',
  'coreutils',
  'nodejs',
  'python3',
  'ufw',
  'cloud-init',
]);
const SSH_KEY_PREFIX_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521|sk-ssh-ed25519@openssh\.com)\s+[A-Za-z0-9+/=]{20,}(\s+[^\r\n]*)?$/;

export function assertSafeSystemdUnit(unit: string): string {
  const trimmed = unit.trim();
  if (!SYSTEMD_UNIT_RE.test(trimmed) || trimmed.startsWith('-')) {
    throw new ValidationError(`Nome de unit systemd inválido: ${unit}`);
  }
  return trimmed;
}

export function assertSafePid(pid: number, selfPid = process.pid): number {
  if (!Number.isInteger(pid) || pid <= 1) {
    throw new ValidationError('PID inválido ou protegido (PID 1 não pode receber sinais).');
  }
  if (pid === selfPid) {
    throw new ValidationError('Não é permitido encerrar o próprio processo do painel.');
  }
  return pid;
}

export function assertSafeCronSchedule(schedule: string): string {
  const trimmed = schedule.trim();
  if (CRON_MACRO_RE.test(trimmed)) return trimmed;
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5 || !parts.every((p) => CRON_FIELD_RE.test(p))) {
    throw new ValidationError(
      'Expressão cron inválida. Use 5 campos (ex: "0 */6 * * *") ou macro (@daily, @hourly).',
    );
  }
  return parts.join(' ');
}

export function assertSafeCronCommand(command: string): string {
  const trimmed = command.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new ValidationError('Comando cron inválido (não pode conter quebras de linha).');
  }
  return trimmed;
}

export function assertSafeNetworkTarget(target: string): string {
  const trimmed = target.trim();
  if (
    !HOSTNAME_OR_IP_RE.test(trimmed) ||
    trimmed.startsWith('-') ||
    trimmed.includes('..')
  ) {
    throw new ValidationError(`Alvo de rede inválido: ${target}`);
  }
  return trimmed;
}

export function assertSafeUfwPort(port: string): string {
  const trimmed = port.trim();
  const match = trimmed.match(UFW_PORT_RE);
  if (!match) {
    throw new ValidationError('Porta inválida. Use número (ex: 8080) ou faixa (ex: 8000:8010).');
  }
  const p1 = Number.parseInt(match[1]!, 10);
  const p2 = match[3] ? Number.parseInt(match[3], 10) : p1;
  if (p1 < 1 || p1 > 65535 || p2 < 1 || p2 > 65535 || p2 < p1) {
    throw new ValidationError('Porta fora do intervalo permitido (1-65535).');
  }
  return trimmed;
}

export function assertSafeSshPublicKey(publicKey: string): string {
  const trimmed = publicKey.trim();
  if (/[\r\n\0]/.test(trimmed) || !SSH_KEY_PREFIX_RE.test(trimmed)) {
    throw new ValidationError(
      'Chave pública SSH inválida. Deve ser uma linha começando com ssh-ed25519, ssh-rsa ou ecdsa-sha2-*.',
    );
  }
  return trimmed;
}

export function assertSafeIpOrCidr(value: string): string {
  const trimmed = value.trim();
  if (!IP_OR_CIDR_RE.test(trimmed) || trimmed.includes('..') || trimmed.startsWith('-')) {
    throw new ValidationError(`Endereço IP ou CIDR inválido: ${value}`);
  }
  const [addr, maskRaw, extra] = trimmed.split('/');
  if (extra !== undefined || !addr) {
    throw new ValidationError(`Endereço IP ou CIDR inválido: ${value}`);
  }
  const ipVersion = net.isIP(addr);
  if (ipVersion === 0) {
    throw new ValidationError(`Endereço IP inválido: ${addr}`);
  }
  if (maskRaw !== undefined) {
    if (!/^\d{1,3}$/.test(maskRaw)) {
      throw new ValidationError(`Máscara CIDR inválida: /${maskRaw}`);
    }
    const mask = Number.parseInt(maskRaw, 10);
    const maxMask = ipVersion === 6 ? 128 : 32;
    if (!Number.isInteger(mask) || mask < 0 || mask > maxMask) {
      throw new ValidationError(`Máscara CIDR inválida: /${maskRaw}`);
    }
  }
  return trimmed;
}

export function assertSafeAptPackageName(pkg: string, mode: 'install' | 'remove' = 'install'): string {
  const trimmed = pkg.trim().toLowerCase();
  if (!APT_PACKAGE_RE.test(trimmed)) {
    throw new ValidationError(`Nome de pacote APT inválido: ${pkg}`);
  }
  if (mode === 'remove' && PROTECTED_APT_PACKAGES.has(trimmed)) {
    throw new ValidationError(`Pacote crítico do sistema protegido contra remoção: ${trimmed}`);
  }
  return trimmed;
}
