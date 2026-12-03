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
  unitType: z.enum(['service', 'timer']).default('service'),
  loadState: z.string(),
  activeState: z.string(),
  subState: z.string(),
  description: z.string(),
  enabledState: z.string().nullable(),
});

export const SystemdUnitDetailsSchema = z.object({
  name: z.string(),
  activeState: z.string(),
  subState: z.string(),
  mainPid: z.number().int().nullable(),
  memoryCurrentBytes: z.number().nonnegative().nullable(),
  cpuUsageNsec: z.number().nonnegative().nullable(),
  activeEnterTimestamp: z.string().nullable(),
  nextElapseTimestamp: z.string().nullable(),
  lastTriggerTimestamp: z.string().nullable(),
  fragmentPath: z.string().nullable(),
});

export const SystemdActionSchema = z.enum(['start', 'stop', 'restart', 'reload', 'enable', 'disable']);

export const SystemdActionBodySchema = z.object({
  action: SystemdActionSchema,
});

export const SystemdUnitFileResponseSchema = z.object({
  name: z.string(),
  path: z.string().nullable(),
  content: z.string(),
  isCustom: z.boolean(),
  editable: z.boolean(),
});

export const SaveSystemdUnitBodySchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9@_.-]{1,100}\.(service|timer)$/, 'Nome deve terminar em .service ou .timer'),
  content: z.string().min(10).max(32_768),
  enableNow: z.boolean().default(false),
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

export const UpdateCronJobBodySchema = CreateCronJobBodySchema;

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
  rebootRequired: z.boolean().default(false),
  rebootRequiredPackages: z.array(z.string()).default([]),
  checkedAt: z.string().datetime(),
});

export const AptActionBodySchema = z.object({
  action: z.enum(['update', 'upgrade', 'autoremove', 'clean', 'fix-broken']),
});

export const AptSearchItemSchema = z.object({
  name: z.string(),
  description: z.string(),
  installed: z.boolean(),
});

export const AptPackagesBodySchema = z.object({
  packages: z
    .array(z.string().trim().regex(/^[a-z0-9][a-z0-9+.-]{0,127}$/, 'Nome de pacote inválido'))
    .min(1)
    .max(10),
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
  fromIp: z.string().trim().max(64).optional(),
  comment: z.string().trim().max(80).optional(),
});

export const UfwToggleBodySchema = z.object({
  enabled: z.boolean(),
});

export const UfwBanIpBodySchema = z.object({
  ip: z.string().trim().min(3).max(64),
  comment: z.string().trim().max(80).optional(),
});

export const SshIntrusionEntrySchema = z.object({
  ip: z.string(),
  attempts: z.number().int().nonnegative(),
  users: z.array(z.string()),
  lastSeen: z.string(),
  banned: z.boolean(),
});

export const Fail2BanJailSchema = z.object({
  name: z.string(),
  currentlyFailed: z.number().int().nonnegative(),
  totalFailed: z.number().int().nonnegative(),
  currentlyBanned: z.number().int().nonnegative(),
  totalBanned: z.number().int().nonnegative(),
  bannedIps: z.array(z.string()),
});

export const SecurityIntrusionsResponseSchema = z.object({
  sshFailedAttempts: z.array(SshIntrusionEntrySchema),
  fail2banInstalled: z.boolean(),
  fail2banJails: z.array(Fail2BanJailSchema),
  checkedAt: z.string().datetime(),
});

export const Fail2BanUnbanBodySchema = z.object({
  jail: z.string().trim().min(1).max(64),
  ip: z.string().trim().min(3).max(64),
});

export const Fail2BanBanBodySchema = Fail2BanUnbanBodySchema;

export const VmSshIdentityResponseSchema = z.object({
  exists: z.boolean(),
  publicKey: z.string().nullable(),
  fingerprint: z.string().nullable(),
  keyType: z.string().nullable(),
  knownHosts: z.array(z.string()),
});

export const AddKnownHostBodySchema = z.object({
  host: z
    .string()
    .trim()
    .toLowerCase()
    .min(2)
    .max(180)
    .regex(/^[a-z0-9](?:[a-z0-9.-]{0,178}[a-z0-9])$/, 'Hostname inválido (ex: github.com)'),
});

export const LinuxLoginUserSchema = z.object({
  username: z.string(),
  uid: z.number().int(),
  home: z.string(),
  shell: z.string(),
  isSudo: z.boolean(),
});

export const SecurityPostureResponseSchema = z.object({
  sshPort: z.string(),
  permitRootLogin: z.string(),
  passwordAuthentication: z.string(),
  pubkeyAuthentication: z.string(),
  ufwDefaultIncoming: z.string().nullable(),
  ufwDefaultOutgoing: z.string().nullable(),
  loginUsers: z.array(LinuxLoginUserSchema),
  warnings: z.array(z.string()),
});

// --- SISTEMA, KERNEL (DMESG), SWAP, /ETC/HOSTS & ORACLE KEEP-ALIVE ---
export const SwapDeviceSchema = z.object({
  name: z.string(),
  type: z.string(),
  size: z.string(),
  used: z.string(),
  priority: z.string(),
});

export const OracleKeepAliveControlSchema = z.object({
  found: z.boolean(),
  kind: z.enum(['daemonset', 'deployment', 'none']),
  namespace: z.string(),
  name: z.string(),
  paused: z.boolean(),
  desired: z.number().int().nonnegative(),
  ready: z.number().int().nonnegative(),
  image: z.string().nullable(),
  env: z.record(z.string(), z.string()),
});

export const HostSystemInfoResponseSchema = z.object({
  hostname: z.string(),
  timezone: z.string(),
  kernelRelease: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  swap: z.object({
    totalBytes: z.number().nonnegative(),
    usedBytes: z.number().nonnegative(),
    devices: z.array(SwapDeviceSchema),
  }),
  hostsContent: z.string(),
  sysctlHighlights: z.array(z.object({ key: z.string(), value: z.string() })),
  keepalive: OracleKeepAliveControlSchema,
});

export const DmesgEntrySchema = z.object({
  message: z.string(),
  isOom: z.boolean(),
  isError: z.boolean(),
});

export const DmesgResponseSchema = z.object({
  entries: z.array(DmesgEntrySchema),
  oomCount: z.number().int().nonnegative(),
});

export const UpdateHostnameBodySchema = z.object({
  hostname: z
    .string()
    .trim()
    .min(1)
    .max(63)
    .regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i, 'Hostname inválido (RFC 1123)'),
});

export const UpdateTimezoneBodySchema = z.object({
  timezone: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[A-Za-z0-9_+-]+(\/[A-Za-z0-9_+-]+)*$/, 'Timezone inválido (ex: America/Sao_Paulo)'),
});

export const UpdateHostsFileBodySchema = z.object({
  content: z.string().min(1).max(65_536),
});

export const ResizeSwapBodySchema = z.object({
  sizeGb: z.number().int().min(0).max(32),
});

export const KeepAliveActionBodySchema = z.object({
  action: z.enum(['pause', 'resume', 'restart']),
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
  tool: z.enum(['ping', 'dig', 'tcp', 'tls']),
  target: z.string().trim().min(1).max(253),
  port: z.number().int().min(1).max(65535).optional(),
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
export type SystemdUnitFileResponse = z.infer<typeof SystemdUnitFileResponseSchema>;
export type SaveSystemdUnitBody = z.infer<typeof SaveSystemdUnitBodySchema>;
export type AptSearchItem = z.infer<typeof AptSearchItemSchema>;
export type AptPackagesBody = z.infer<typeof AptPackagesBodySchema>;
export type UfwToggleBody = z.infer<typeof UfwToggleBodySchema>;
export type UfwBanIpBody = z.infer<typeof UfwBanIpBodySchema>;
export type SshIntrusionEntry = z.infer<typeof SshIntrusionEntrySchema>;
export type Fail2BanJail = z.infer<typeof Fail2BanJailSchema>;
export type SecurityIntrusionsResponse = z.infer<typeof SecurityIntrusionsResponseSchema>;
export type Fail2BanUnbanBody = z.infer<typeof Fail2BanUnbanBodySchema>;
export type SwapDevice = z.infer<typeof SwapDeviceSchema>;
export type OracleKeepAliveControl = z.infer<typeof OracleKeepAliveControlSchema>;
export type HostSystemInfoResponse = z.infer<typeof HostSystemInfoResponseSchema>;
export type DmesgEntry = z.infer<typeof DmesgEntrySchema>;
export type DmesgResponse = z.infer<typeof DmesgResponseSchema>;
export type UpdateHostnameBody = z.infer<typeof UpdateHostnameBodySchema>;
export type UpdateTimezoneBody = z.infer<typeof UpdateTimezoneBodySchema>;
export type UpdateHostsFileBody = z.infer<typeof UpdateHostsFileBodySchema>;
export type ResizeSwapBody = z.infer<typeof ResizeSwapBodySchema>;
export type KeepAliveActionBody = z.infer<typeof KeepAliveActionBodySchema>;
export type SystemdUnitDetails = z.infer<typeof SystemdUnitDetailsSchema>;
export type UpdateCronJobBody = z.infer<typeof UpdateCronJobBodySchema>;
export type Fail2BanBanBody = z.infer<typeof Fail2BanBanBodySchema>;
export type VmSshIdentityResponse = z.infer<typeof VmSshIdentityResponseSchema>;
export type AddKnownHostBody = z.infer<typeof AddKnownHostBodySchema>;
export type LinuxLoginUser = z.infer<typeof LinuxLoginUserSchema>;
export type SecurityPostureResponse = z.infer<typeof SecurityPostureResponseSchema>;
