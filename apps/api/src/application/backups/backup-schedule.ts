import type { BackupPolicy } from '@vmcontrol/shared';

const HOUR_MS = 60 * 60 * 1000;
const RETRY_EVERY_MS = HOUR_MS;
const RETRY_WINDOW_MS = 6 * HOUR_MS;

type SchedulePolicy = Pick<
  BackupPolicy,
  'enabled' | 'schedule' | 'hourUtc' | 'lastRunAt' | 'lastStatus'
>;

/** Último horário UTC agendado que já passou. */
function lastSlot(policy: Pick<SchedulePolicy, 'schedule' | 'hourUtc'>, now: Date): number {
  const slot = new Date(now);
  slot.setUTCHours(policy.hourUtc, 0, 0, 0);
  if (slot > now) slot.setUTCDate(slot.getUTCDate() - 1);
  if (policy.schedule === 'weekly') slot.setUTCDate(slot.getUTCDate() - slot.getUTCDay());
  return slot.getTime();
}

/**
 * Decide se a política de backup deve executar agora.
 * Para daily/weekly, compara `lastRunAt` contra o slot UTC (evita que uma execução
 * manual no mesmo dia pule o agendamento). Se o painel estava fora do ar no horário,
 * roda ao voltar; se a última tentativa falhou, tenta de novo a cada hora por 6h.
 */
export function isBackupDue(policy: SchedulePolicy, now: Date): boolean {
  if (!policy.enabled || policy.schedule === 'manual') return false;
  const nowMs = now.getTime();
  const lastMs = policy.lastRunAt ? Date.parse(policy.lastRunAt) : 0;
  const canRetry = policy.lastStatus === 'error' && nowMs - lastMs >= RETRY_EVERY_MS;
  if (policy.schedule === 'every6h') return canRetry || nowMs - lastMs >= 6 * HOUR_MS;

  const slot = lastSlot(policy, now);
  if (!policy.lastRunAt) return nowMs - slot < HOUR_MS;
  return lastMs < slot || (canRetry && nowMs - slot < RETRY_WINDOW_MS);
}
