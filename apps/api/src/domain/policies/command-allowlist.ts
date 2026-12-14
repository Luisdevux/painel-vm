import { CommandDeniedError } from '../errors/app-error.js';

export interface AllowedBinaryRule {
  allowSudo: boolean;
}

/**
 * Allowlist explícita de executáveis permitidos via execFile (sem shell).
 * Qualquer comando fora desta lista é rejeitado antes de tocar o SO.
 */
export const ALLOWED_BINARIES: Readonly<Record<string, AllowedBinaryRule>> = {
  df: { allowSudo: false },
  du: { allowSudo: true },
  ss: { allowSudo: true },
  ps: { allowSudo: false },
  kill: { allowSudo: true },
  systemctl: { allowSudo: true },
  journalctl: { allowSudo: true },
  crontab: { allowSudo: false },
  'apt-get': { allowSudo: true },
  'apt-cache': { allowSudo: false },
  apt: { allowSudo: false },
  ufw: { allowSudo: true },
  crictl: { allowSudo: true },
  docker: { allowSudo: false },
  kubectl: { allowSudo: false },
  tar: { allowSudo: true },
  unzip: { allowSudo: false },
  mkdir: { allowSudo: true },
  caddy: { allowSudo: true },
  nginx: { allowSudo: true },
  openssl: { allowSudo: false },
  last: { allowSudo: false },
  ping: { allowSudo: false },
  dig: { allowSudo: false },
  reboot: { allowSudo: true },
  git: { allowSudo: false },
  'systemd-run': { allowSudo: true },
  dmesg: { allowSudo: true },
  sysctl: { allowSudo: false },
  hostnamectl: { allowSudo: true },
  timedatectl: { allowSudo: true },
  swapon: { allowSudo: true },
  swapoff: { allowSudo: true },
  fallocate: { allowSudo: true },
  mkswap: { allowSudo: true },
  'dpkg-query': { allowSudo: false },
  'fail2ban-client': { allowSudo: true },
  usermod: { allowSudo: true },
  chmod: { allowSudo: true },
  cp: { allowSudo: true },
  unlink: { allowSudo: true },
  cat: { allowSudo: true },
  tail: { allowSudo: true },
  'ssh-keygen': { allowSudo: false },
  'ssh-keyscan': { allowSudo: false },
};

export function assertCommandAllowed(binary: string, args: readonly string[], useSudo: boolean): void {
  if (!binary || binary.includes('/') || binary.includes('\\') || binary.includes('\0')) {
    throw new CommandDeniedError(`Binário inválido: ${binary}`);
  }

  const rule = Object.hasOwn(ALLOWED_BINARIES, binary) ? ALLOWED_BINARIES[binary] : undefined;
  if (!rule) {
    throw new CommandDeniedError(`Executável não autorizado: ${binary}`);
  }

  if (useSudo && !rule.allowSudo) {
    throw new CommandDeniedError(`Elevação sudo não permitida para o binário: ${binary}`);
  }

  for (const arg of args) {
    if (arg.includes('\0')) {
      throw new CommandDeniedError('Argumento contém byte nulo proibido.');
    }
  }
}
