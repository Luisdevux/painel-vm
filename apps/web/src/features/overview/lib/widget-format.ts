import type { BackupPolicy } from '@vmcontrol/shared';
import { formatBytes, formatBytesPerSec } from '@/core/utils/format';

const comma = (text: string) => text.replace('.', ',');

export const percent = (value: number) => comma(`${value.toFixed(1)}%`);
export const decimal = (value: number, digits = 1) => comma(value.toFixed(digits));
export const bytes = (value: number) => comma(formatBytes(value));
export const bytesPerSec = (value: number) => comma(formatBytesPerSec(value));

export function usedOf(used: number, total: number): string {
  const [amount, unit] = bytes(used).split(' ');
  const whole = bytes(total);
  return `${whole.endsWith(` ${unit}`) ? amount : `${amount} ${unit}`} de ${whole}`;
}

export function ratio(part: number, total: number): number {
  return total > 0 ? (part / total) * 100 : 0;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function shortDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${time}`;
}

export function processName(command: string): string {
  const program = command.trim().split(/\s+/)[0] ?? '';
  if (program.startsWith('[')) return program;
  return program.slice(program.lastIndexOf('/') + 1).replace(/:$/, '') || command;
}

export function volumeSize(capacity: string | null): string {
  const match = /^([\d.]+)([KMGT])i?$/.exec(capacity ?? '');
  return match ? `${comma(match[1]!)} ${match[2]}B` : (capacity ?? '—');
}

export function policySchedule(policy: Pick<BackupPolicy, 'schedule' | 'hourUtc'>): string {
  const hour = new Date(Date.UTC(2026, 0, 1, policy.hourUtc)).getHours();
  const at = `às ${String(hour).padStart(2, '0')}:00`;
  switch (policy.schedule) {
    case 'daily':
      return `Todo dia ${at}`;
    case 'weekly':
      return `Toda semana ${at}`;
    case 'every6h':
      return 'A cada 6 horas';
    case 'manual':
      return 'Manual';
  }
}

const ACTION_LABELS: Record<string, string> = {
  'auth.sudo.unlock': 'Modo Elevado liberado',
  'auth.sudo.lock': 'Modo Elevado bloqueado',
  'auth.pin.setup': 'PIN criado',
  'auth.pin.change': 'PIN trocado',
  'auth.local.login': 'Entrada no painel',
  'backups.policy.run': 'Backup executado',
  'backups.policy.save': 'Política de backup salva',
  'backups.remote.restore': 'Backup restaurado',
  'buckets.object.upload': 'Arquivo enviado ao bucket',
  'buckets.object.delete': 'Arquivo do bucket apagado',
  'cloudflare.tunnel.publish': 'Domínio publicado',
  'cloudflare.tunnel.routes.save': 'Rotas do túnel salvas',
  'deploy.app.launch': 'Aplicativo publicado',
  'deploy.app.undeploy': 'Aplicativo removido',
  'files.write': 'Arquivo salvo',
  'files.delete': 'Arquivo apagado',
  'host.panel.self_update': 'Painel atualizado',
  'host.power.reboot': 'Servidor reiniciado',
  'k8s.pvc.create': 'Disco criado',
  'k8s.pod.delete': 'Pod apagado',
  'k8s.pod.exec': 'Terminal do pod aberto',
  'k8s.workload.restart': 'App reiniciado',
  'k8s.workload.scale': 'Réplicas alteradas',
};

export function auditActionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export interface ChartPoint {
  ts: string;
  value: number;
}

export function chartPath(points: ChartPoint[]): string {
  const start = Date.parse(points[0]?.ts ?? '');
  const span = Date.parse(points.at(-1)?.ts ?? '') - start;
  if (points.length < 2 || !(span > 0)) return '';
  return points
    .map(({ ts, value }, i) => {
      const x = ((Date.parse(ts) - start) / span) * 400;
      const y = 100 - Math.max(0, Math.min(100, value));
      return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join('');
}
