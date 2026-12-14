import { z } from 'zod';

export const AlertChannelTypeSchema = z.enum([
  'discord',
  'telegram',
  'webhook',
  'ntfy',
  'slack',
  'email',
]);

export const AlertSeveritySchema = z.enum(['info', 'warning', 'critical']);

export const AlertMetricTypeSchema = z.enum([
  'cpu_percent',
  'memory_percent',
  'disk_percent',
  'swap_percent',
  'health_check_down',
  'k8s_pod_crash',
  'systemd_unit_failed',
  'cloudflare_down',
  'ssh_login',
  'oci_cost_threshold',
  'docker_container_unhealthy',
  'ssl_cert_expiring',
  'oom_kill_detected',
  'reboot_required',
]);

export const AlertRemediationActionSchema = z.enum([
  'none',
  'disk_crictl_prune',
  'disk_journal_vacuum',
  'systemd_restart',
  'k8s_rollout_restart',
  'docker_restart',
]);

export const AlertRemediationConfigSchema = z.object({
  enabled: z.boolean().default(false),
  action: AlertRemediationActionSchema.default('none'),
  target: z.string().trim().max(160).nullable().default(null),
  cooldownMinutes: z.number().int().min(15).max(1_440).default(30),
  maxExecutionsPerDay: z.number().int().min(1).max(10).default(3),
});

export const AlertRemediationResultSchema = z.object({
  action: AlertRemediationActionSchema,
  target: z.string().nullable(),
  ok: z.boolean(),
  summary: z.string(),
  executedAt: z.string().datetime(),
});

export const AlertChannelViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: AlertChannelTypeSchema,
  enabled: z.boolean(),
  targetPreview: z.string(),
  createdAt: z.string().datetime(),
  lastTestedAt: z.string().datetime().nullable(),
  lastTestOk: z.boolean().nullable(),
  lastError: z.string().nullable(),
});

export const CreateAlertChannelBodySchema = z.object({
  name: z.string().trim().min(1, 'Nome obrigatório').max(80),
  type: AlertChannelTypeSchema,
  enabled: z.boolean().default(true),
  webhookUrl: z.string().trim().url('URL de webhook inválida').optional(),
  telegramBotToken: z.string().trim().min(10).max(200).optional(),
  telegramChatId: z.string().trim().min(1).max(64).optional(),
  webhookHeaderName: z.string().trim().max(80).optional(),
  webhookHeaderValue: z.string().trim().max(256).optional(),
  // ntfy.sh ou self-hosted ntfy
  ntfyServerUrl: z.string().trim().url('URL do servidor ntfy inválida').optional(),
  ntfyTopic: z.string().trim().min(1).max(120).optional(),
  ntfyToken: z.string().trim().max(256).optional(),
  ntfyPriority: z.number().int().min(1).max(5).optional(),
  // SMTP Email (Node.js nativo)
  smtpHost: z.string().trim().min(1).max(200).optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().trim().max(200).optional(),
  smtpPass: z.string().max(256).optional(),
  smtpFrom: z.string().trim().email('E-mail remetente inválido').optional(),
  smtpTo: z.string().trim().email('E-mail destinatário inválido').optional(),
});

export const UpdateAlertChannelBodySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  enabled: z.boolean().optional(),
  webhookUrl: z.string().trim().url('URL de webhook inválida').optional(),
  telegramBotToken: z.string().trim().min(10).max(200).optional(),
  telegramChatId: z.string().trim().min(1).max(64).optional(),
  webhookHeaderName: z.string().trim().max(80).optional(),
  webhookHeaderValue: z.string().trim().max(256).optional(),
  ntfyServerUrl: z.string().trim().url('URL do servidor ntfy inválida').optional(),
  ntfyTopic: z.string().trim().min(1).max(120).optional(),
  ntfyToken: z.string().trim().max(256).optional(),
  ntfyPriority: z.number().int().min(1).max(5).optional(),
  smtpHost: z.string().trim().min(1).max(200).optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
  smtpSecure: z.boolean().optional(),
  smtpUser: z.string().trim().max(200).optional(),
  smtpPass: z.string().max(256).optional(),
  smtpFrom: z.string().trim().email('E-mail remetente inválido').optional(),
  smtpTo: z.string().trim().email('E-mail destinatário inválido').optional(),
});

export const AlertMaintenanceWindowSchema = z.object({
  id: z.string(),
  reason: z.string(),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  ruleIds: z.array(z.string()),
  showOnStatusPage: z.boolean().default(false),
  createdBy: z.string(),
  createdAt: z.string().datetime(),
});

export const CreateAlertMaintenanceBodySchema = z.object({
  reason: z.string().trim().min(2, 'Informe o motivo da manutenção').max(200),
  durationMinutes: z.number().int().min(5).max(10_080).optional(),
  endsAt: z.string().datetime().optional(),
  ruleIds: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  showOnStatusPage: z.boolean().default(false),
});

export const AlertRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  metric: AlertMetricTypeSchema,
  severity: AlertSeveritySchema,
  enabled: z.boolean(),
  threshold: z.number().nullable(),
  durationSeconds: z.number().int().min(0).max(86_400),
  cooldownMinutes: z.number().int().min(1).max(1_440),
  targetFilter: z.string().nullable(),
  notifyOnRecovery: z.boolean(),
  remediation: AlertRemediationConfigSchema.optional(),
  active: z.boolean(),
  lastTriggeredAt: z.string().datetime().nullable(),
  lastResolvedAt: z.string().datetime().nullable(),
  lastRemediation: AlertRemediationResultSchema.nullable().optional(),
  remediationsToday: z.number().int().nonnegative().optional(),
});

export const CreateAlertRuleBodySchema = z.object({
  name: z.string().trim().min(1, 'Nome obrigatório').max(100),
  metric: AlertMetricTypeSchema,
  severity: AlertSeveritySchema.default('warning'),
  enabled: z.boolean().default(true),
  threshold: z.number().min(0).max(10_000).nullable().default(85),
  durationSeconds: z.number().int().min(0).max(86_400).default(60),
  cooldownMinutes: z.number().int().min(1).max(1_440).default(15),
  targetFilter: z.string().trim().max(120).nullable().optional(),
  notifyOnRecovery: z.boolean().default(true),
  remediation: AlertRemediationConfigSchema.optional(),
});

export const UpdateAlertRuleBodySchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  severity: AlertSeveritySchema.optional(),
  enabled: z.boolean().optional(),
  threshold: z.number().min(0).max(10_000).nullable().optional(),
  durationSeconds: z.number().int().min(0).max(86_400).optional(),
  cooldownMinutes: z.number().int().min(1).max(1_440).optional(),
  targetFilter: z.string().trim().max(120).nullable().optional(),
  notifyOnRecovery: z.boolean().optional(),
  remediation: AlertRemediationConfigSchema.optional(),
});

export const AlertEventSchema = z.object({
  id: z.string(),
  ruleId: z.string(),
  ruleName: z.string(),
  metric: AlertMetricTypeSchema,
  severity: AlertSeveritySchema,
  state: z.enum(['firing', 'resolved']),
  message: z.string(),
  value: z.number().nullable(),
  notifiedChannels: z.array(z.string()),
  remediationResult: AlertRemediationResultSchema.nullable().optional(),
  ts: z.string().datetime(),
});

export const AlertsOverviewResponseSchema = z.object({
  source: z.enum(['mongodb', 'memory']),
  channels: z.array(AlertChannelViewSchema),
  rules: z.array(AlertRuleSchema),
  events: z.array(AlertEventSchema),
  activeFiringCount: z.number().int().nonnegative(),
  maintenanceWindows: z.array(AlertMaintenanceWindowSchema).default([]),
  activeMaintenance: AlertMaintenanceWindowSchema.nullable().default(null),
});

export const AlertChannelTestResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  testedAt: z.string().datetime(),
});

export type AlertChannelType = z.infer<typeof AlertChannelTypeSchema>;
export type AlertSeverity = z.infer<typeof AlertSeveritySchema>;
export type AlertMetricType = z.infer<typeof AlertMetricTypeSchema>;
export type AlertRemediationAction = z.infer<typeof AlertRemediationActionSchema>;
export type AlertRemediationConfig = z.infer<typeof AlertRemediationConfigSchema>;
export type AlertRemediationResult = z.infer<typeof AlertRemediationResultSchema>;
export type AlertChannelView = z.infer<typeof AlertChannelViewSchema>;
export type CreateAlertChannelBody = z.infer<typeof CreateAlertChannelBodySchema>;
export type UpdateAlertChannelBody = z.infer<typeof UpdateAlertChannelBodySchema>;
export type AlertMaintenanceWindow = z.infer<typeof AlertMaintenanceWindowSchema>;
export type CreateAlertMaintenanceBody = z.infer<typeof CreateAlertMaintenanceBodySchema>;
export type AlertRule = z.infer<typeof AlertRuleSchema>;
export type CreateAlertRuleBody = z.infer<typeof CreateAlertRuleBodySchema>;
export type UpdateAlertRuleBody = z.infer<typeof UpdateAlertRuleBodySchema>;
export type AlertEvent = z.infer<typeof AlertEventSchema>;
export type AlertsOverviewResponse = z.infer<typeof AlertsOverviewResponseSchema>;
export type AlertChannelTestResult = z.infer<typeof AlertChannelTestResultSchema>;
