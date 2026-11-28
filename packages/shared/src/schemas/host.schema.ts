import { z } from 'zod';

// --- PROCESSOS (htop) ---
export const HostProcessSchema = z.object({
  pid: z.number().int().positive(),
  ppid: z.number().int().nonnegative(),
  user: z.string(),
  state: z.string(),
  cpuPercent: z.number(),
  memPercent: z.number(),
  rssBytes: z.number().nonnegative(),
  elapsed: z.string(),
  command: z.string(),
});

export const ProcessListResponseSchema = z.object({
  total: z.number().int().nonnegative(),
  running: z.number().int().nonnegative(),
  processes: z.array(HostProcessSchema),
  collectedAt: z.string().datetime(),
});

export const SignalProcessBodySchema = z.object({
  signal: z.enum(['SIGTERM', 'SIGKILL', 'SIGHUP']),
});

// --- SYSTEMD & JOURNALCTL ---
export const SystemdUnitSchema = z.object({
  name: z.string(),
  loadState: z.string(),
  activeState: z.string(),
  subState: z.string(),
  description: z.string(),
  enabledState: z.string().nullable(),
});

export const SystemdActionSchema = z.enum(['start', 'stop', 'restart', 'reload', 'enable', 'disable']);

export const SystemdActionBodySchema = z.object({
  action: SystemdActionSchema,
});

export const JournalQuerySchema = z.object({
  unit: z.string().max(128).optional(),
  priority: z.enum(['all', 'err', 'warning', 'info']).default('all'),
  lines: z.coerce.number().int().min(10).max(500).default(150),
});

export const JournalEntrySchema = z.object({
  ts: z.string(),
  unit: z.string(),
  priority: z.number().int().nullable(),
  message: z.string(),
});

export const JournalResponseSchema = z.object({
  unit: z.string().nullable(),
  entries: z.array(JournalEntrySchema),
});

// --- CRON ---
export const CronJobSchema = z.object({
  index: z.number().int().nonnegative(),
  schedule: z.string(),
  command: z.string(),
  enabled: z.boolean(),
  comment: z.string().nullable(),
  raw: z.string(),
});

export const CronListResponseSchema = z.object({
  user: z.string(),
  jobs: z.array(CronJobSchema),
});

export const CreateCronJobBodySchema = z.object({
  schedule: z.string().trim().min(5).max(80),
  command: z.string().trim().min(1).max(500),
  comment: z.string().trim().max(160).optional(),
  enabled: z.boolean().default(true),
});

export const ToggleCronJobBodySchema = z.object({
  enabled: z.boolean(),
});

export const CronRunResultSchema = z.object({
  ok: z.boolean(),
  exitCode: z.number().int(),
  stdout: z.string(),
  stderr: z.string(),
  durationMs: z.number().nonnegative(),
});

// --- PACOTES APT & ENERGIA ---
export const AptPackageSchema = z.object({
  name: z.string(),
  currentVersion: z.string(),
  newVersion: z.string(),
  architecture: z.string(),
  repo: z.string(),
  isSecurity: z.boolean(),
});

export const AptStatusResponseSchema = z.object({
  upgradableCount: z.number().int().nonnegative(),
  securityCount: z.number().int().nonnegative(),
  packages: z.array(AptPackageSchema),
  checkedAt: z.string().datetime(),
});

export const AptActionBodySchema = z.object({
  action: z.enum(['update', 'upgrade', 'autoremove', 'clean']),
});

export const CommandOutputResponseSchema = z.object({
  ok: z.boolean(),
  output: z.string(),
  durationMs: z.number().nonnegative(),
});

export const RebootHostBodySchema = z.object({
  confirmHostname: z.string().trim().min(1),
});

// --- REDE, FIREWALL (UFW) & SSH ---
export const ListeningPortSchema = z.object({
  protocol: z.string(),
  localAddress: z.string(),
  localPort: z.string(),
  state: z.string(),
  processName: z.string().nullable(),
  pid: z.number().int().nullable(),
});

export const NetworkInterfaceInfoSchema = z.object({
  name: z.string(),
  mac: z.string(),
  internal: z.boolean(),
  addresses: z.array(
    z.object({
      family: z.string(),
      address: z.string(),
      cidr: z.string().nullable(),
    }),
  ),
});

export const UfwRuleSchema = z.object({
  number: z.number().int().positive(),
  to: z.string(),
  action: z.string(),
  from: z.string(),
  raw: z.string(),
});

export const UfwStatusSchema = z.object({
  available: z.boolean(),
  active: z.boolean(),
  rules: z.array(UfwRuleSchema),
  raw: z.string(),
});

export const AddUfwRuleBodySchema = z.object({
  action: z.enum(['allow', 'deny', 'limit']),
  port: z.string().trim().min(1).max(20),
  protocol: z.enum(['tcp', 'udp', 'any']).default('tcp'),
  comment: z.string().trim().max(80).optional(),
});

export const SshAuthorizedKeySchema = z.object({
  index: z.number().int().nonnegative(),
  type: z.string(),
  comment: z.string(),
  preview: z.string(),
});

export const AddSshKeyBodySchema = z.object({
  publicKey: z.string().trim().min(20).max(4096),
});

export const LoginHistoryEntrySchema = z.object({
  user: z.string(),
  tty: z.string(),
  host: z.string(),
  startedAt: z.string(),
  raw: z.string(),
});

export const NetworkOverviewResponseSchema = z.object({
  interfaces: z.array(NetworkInterfaceInfoSchema),
  ports: z.array(ListeningPortSchema),
  ufw: UfwStatusSchema,
  sshKeys: z.array(SshAuthorizedKeySchema),
  recentLogins: z.array(LoginHistoryEntrySchema),
});

export const NetworkDiagnosticBodySchema = z.object({
  tool: z.enum(['ping', 'dig']),
  target: z.string().trim().min(1).max(253),
});

export type HostProcess = z.infer<typeof HostProcessSchema>;
export type ProcessListResponse = z.infer<typeof ProcessListResponseSchema>;
export type SignalProcessBody = z.infer<typeof SignalProcessBodySchema>;
export type SystemdUnit = z.infer<typeof SystemdUnitSchema>;
export type SystemdAction = z.infer<typeof SystemdActionSchema>;
export type SystemdActionBody = z.infer<typeof SystemdActionBodySchema>;
export type JournalQuery = z.infer<typeof JournalQuerySchema>;
export type JournalEntry = z.infer<typeof JournalEntrySchema>;
export type JournalResponse = z.infer<typeof JournalResponseSchema>;
export type CronJob = z.infer<typeof CronJobSchema>;
export type CronListResponse = z.infer<typeof CronListResponseSchema>;
export type CreateCronJobBody = z.infer<typeof CreateCronJobBodySchema>;
export type ToggleCronJobBody = z.infer<typeof ToggleCronJobBodySchema>;
export type CronRunResult = z.infer<typeof CronRunResultSchema>;
export type AptPackage = z.infer<typeof AptPackageSchema>;
export type AptStatusResponse = z.infer<typeof AptStatusResponseSchema>;
export type AptActionBody = z.infer<typeof AptActionBodySchema>;
export type CommandOutputResponse = z.infer<typeof CommandOutputResponseSchema>;
export type RebootHostBody = z.infer<typeof RebootHostBodySchema>;
export type ListeningPort = z.infer<typeof ListeningPortSchema>;
export type NetworkInterfaceInfo = z.infer<typeof NetworkInterfaceInfoSchema>;
export type UfwRule = z.infer<typeof UfwRuleSchema>;
export type UfwStatus = z.infer<typeof UfwStatusSchema>;
export type AddUfwRuleBody = z.infer<typeof AddUfwRuleBodySchema>;
export type SshAuthorizedKey = z.infer<typeof SshAuthorizedKeySchema>;
export type AddSshKeyBody = z.infer<typeof AddSshKeyBodySchema>;
export type LoginHistoryEntry = z.infer<typeof LoginHistoryEntrySchema>;
export type NetworkOverviewResponse = z.infer<typeof NetworkOverviewResponseSchema>;
export type NetworkDiagnosticBody = z.infer<typeof NetworkDiagnosticBodySchema>;
