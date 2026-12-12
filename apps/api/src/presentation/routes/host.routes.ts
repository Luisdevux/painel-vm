import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AddKnownHostBodySchema,
  AddSshKeyBodySchema,
  AddUfwRuleBodySchema,
  AptActionBodySchema,
  AptPackagesBodySchema,
  AptSearchItemSchema,
  AptStatusResponseSchema,
  CommandOutputResponseSchema,
  CreateCronJobBodySchema,
  CronListResponseSchema,
  CronRunResultSchema,
  DmesgResponseSchema,
  Fail2BanBanBodySchema,
  Fail2BanUnbanBodySchema,
  HostSystemInfoResponseSchema,
  JournalQuerySchema,
  JournalResponseSchema,
  KeepAliveActionBodySchema,
  NetworkDiagnosticBodySchema,
  NetworkOverviewResponseSchema,
  OracleKeepAliveControlSchema,
  ProcessListResponseSchema,
  RebootHostBodySchema,
  ResizeSwapBodySchema,
  SaveSystemdUnitBodySchema,
  SecurityIntrusionsResponseSchema,
  SecurityPostureResponseSchema,
  SignalProcessBodySchema,
  SshAuthorizedKeySchema,
  SystemdActionBodySchema,
  SystemdUnitDetailsSchema,
  SystemdUnitFileResponseSchema,
  SystemdUnitSchema,
  ToggleCronJobBodySchema,
  UfwBanIpBodySchema,
  UfwStatusSchema,
  UfwToggleBodySchema,
  UpdateCronJobBodySchema,
  UpdateHostnameBodySchema,
  UpdateHostsFileBodySchema,
  UpdateTimezoneBodySchema,
  VmSshIdentityResponseSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { CronService } from '../../application/host/cron.service.js';
import type { HostSystemService } from '../../application/host/host-system.service.js';
import type { NetworkSecurityService } from '../../application/host/network-security.service.js';
import type { PackagesPowerService } from '../../application/host/packages-power.service.js';
import type { ProcessService } from '../../application/host/process.service.js';
import type { SystemdService } from '../../application/host/systemd.service.js';
import { requireOwnerMiddleware, requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface HostRoutesDeps {
  processes: ProcessService;
  systemd: SystemdService;
  cron: CronService;
  packagesPower: PackagesPowerService;
  networkSecurity: NetworkSecurityService;
  hostSystem: HostSystemService;
  audit: AuditService;
}

export async function registerHostRoutes(app: FastifyInstance, deps: HostRoutesDeps): Promise<void> {
  const typed = app.withTypeProvider<ZodTypeProvider>();

  // --- PROCESSOS ---
  typed.get(
    '/api/host/processes',
    {
      schema: {
        querystring: z.object({ limit: z.coerce.number().int().min(10).max(500).default(150) }),
        response: { 200: ProcessListResponseSchema },
      },
    },
    async (request) => deps.processes.list(request.query.limit),
  );

  typed.post(
    '/api/host/processes/:pid/signal',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ pid: z.coerce.number().int().positive() }),
        body: SignalProcessBodySchema,
      },
    },
    async (request) => {
      await deps.processes.sendSignal(request.params.pid, request.body.signal);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: `host.process.${request.body.signal.toLowerCase()}`,
        resource: 'process',
        target: `pid:${request.params.pid}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- SYSTEMD & JOURNALCTL ---
  typed.get(
    '/api/host/services',
    {
      schema: { response: { 200: z.array(SystemdUnitSchema) } },
    },
    async () => deps.systemd.listUnits(),
  );

  typed.post(
    '/api/host/services/:unit/action',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ unit: z.string().min(1).max(128) }),
        body: SystemdActionBodySchema,
      },
    },
    async (request) => {
      await deps.systemd.performAction(request.params.unit, request.body.action);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: `host.systemd.${request.body.action}`,
        resource: 'systemd',
        target: request.params.unit,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.get(
    '/api/host/journal',
    {
      schema: {
        querystring: JournalQuerySchema,
        response: { 200: JournalResponseSchema },
      },
    },
    async (request) => deps.systemd.readJournal(request.query),
  );

  typed.get(
    '/api/host/services/:unit/details',
    {
      schema: {
        params: z.object({ unit: z.string().min(1).max(128) }),
        response: { 200: SystemdUnitDetailsSchema },
      },
    },
    async (request) => deps.systemd.getUnitDetails(request.params.unit),
  );

  typed.get(
    '/api/host/services/:unit/file',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ unit: z.string().min(1).max(128) }),
        response: { 200: SystemdUnitFileResponseSchema },
      },
    },
    async (request) => {
      const unitFile = await deps.systemd.getUnitFile(request.params.unit);
      void deps.audit.record({
        actorEmail: request.actor?.email ?? 'unknown',
        action: 'host.systemd.unit.read',
        resource: 'systemd',
        target: request.params.unit,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return unitFile;
    },
  );

  typed.put(
    '/api/host/services/file',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: SaveSystemdUnitBodySchema,
        response: { 200: SystemdUnitFileResponseSchema },
      },
    },
    async (request) => {
      const saved = await deps.systemd.saveUnitFile(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.systemd.unit.save',
        resource: 'systemd',
        target: saved.name,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return saved;
    },
  );

  typed.delete(
    '/api/host/services/:unit/file',
    {
      preHandler: [requireSudoMiddleware],
      schema: { params: z.object({ unit: z.string().min(1).max(128) }) },
    },
    async (request) => {
      await deps.systemd.deleteUnitFile(request.params.unit);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.systemd.unit.delete',
        resource: 'systemd',
        target: request.params.unit,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- CRON ---
  typed.get(
    '/api/host/cron',
    {
      schema: { response: { 200: CronListResponseSchema } },
    },
    async () => deps.cron.list(),
  );

  typed.post(
    '/api/host/cron',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: CreateCronJobBodySchema,
        response: { 201: CronListResponseSchema },
      },
    },
    async (request, reply) => {
      const updated = await deps.cron.create(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.cron.create',
        resource: 'cron',
        target: request.body.schedule,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { command: request.body.command },
      });
      return reply.status(201).send(updated);
    },
  );

  typed.put(
    '/api/host/cron/:index',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ index: z.coerce.number().int().nonnegative() }),
        body: UpdateCronJobBodySchema,
        response: { 200: CronListResponseSchema },
      },
    },
    async (request) => {
      const updated = await deps.cron.update(request.params.index, request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.cron.update',
        resource: 'cron',
        target: `line:${request.params.index}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
        metadata: { schedule: request.body.schedule, command: request.body.command },
      });
      return updated;
    },
  );

  typed.patch(
    '/api/host/cron/:index',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ index: z.coerce.number().int().nonnegative() }),
        body: ToggleCronJobBodySchema,
        response: { 200: CronListResponseSchema },
      },
    },
    async (request) => {
      const updated = await deps.cron.toggle(request.params.index, request.body.enabled);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: request.body.enabled ? 'host.cron.enable' : 'host.cron.disable',
        resource: 'cron',
        target: `line:${request.params.index}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.delete(
    '/api/host/cron/:index',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ index: z.coerce.number().int().nonnegative() }),
        response: { 200: CronListResponseSchema },
      },
    },
    async (request) => {
      const updated = await deps.cron.remove(request.params.index);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.cron.delete',
        resource: 'cron',
        target: `line:${request.params.index}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );

  typed.post(
    '/api/host/cron/:index/run',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ index: z.coerce.number().int().nonnegative() }),
        response: { 200: CronRunResultSchema },
      },
    },
    async (request) => {
      const result = await deps.cron.runJobByIndex(request.params.index);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.cron.run',
        resource: 'cron',
        target: `line:${request.params.index}`,
        elevated: true,
        status: result.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return result;
    },
  );

  // --- PACOTES APT & ENERGIA ---
  typed.get(
    '/api/host/packages',
    {
      schema: { response: { 200: AptStatusResponseSchema } },
    },
    async () => deps.packagesPower.getAptStatus(),
  );

  typed.post(
    '/api/host/packages/action',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: AptActionBodySchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.packagesPower.runAptAction(request.body.action);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: `host.apt.${request.body.action}`,
        resource: 'apt',
        target: request.body.action,
        elevated: true,
        status: res.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/host/power/reboot',
    {
      preHandler: [requireSudoMiddleware, requireOwnerMiddleware],
      schema: { body: RebootHostBodySchema },
    },
    async (request) => {
      const res = await deps.packagesPower.rebootHost(request.body.confirmHostname);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.power.reboot',
        resource: 'power',
        target: request.body.confirmHostname,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return res;
    },
  );

  // --- REDE, FIREWALL (UFW) & SSH ---
  typed.get(
    '/api/host/network',
    {
      schema: { response: { 200: NetworkOverviewResponseSchema } },
    },
    async () => deps.networkSecurity.getOverview(),
  );

  typed.post(
    '/api/host/network/ufw',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: AddUfwRuleBodySchema,
        response: { 200: UfwStatusSchema },
      },
    },
    async (request) => {
      const status = await deps.networkSecurity.addUfwRule(request.body);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: `host.ufw.${request.body.action}`,
        resource: 'ufw',
        target: `${request.body.port}/${request.body.protocol}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return status;
    },
  );

  typed.delete(
    '/api/host/network/ufw/:ruleNumber',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ ruleNumber: z.coerce.number().int().positive() }),
        response: { 200: UfwStatusSchema },
      },
    },
    async (request) => {
      const status = await deps.networkSecurity.deleteUfwRule(request.params.ruleNumber);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.ufw.delete',
        resource: 'ufw',
        target: `rule:${request.params.ruleNumber}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return status;
    },
  );

  typed.post(
    '/api/host/network/ssh-keys',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: AddSshKeyBodySchema,
        response: { 201: z.array(SshAuthorizedKeySchema) },
      },
    },
    async (request, reply) => {
      const keys = deps.networkSecurity.addSshKey(request.body.publicKey);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.ssh.key.add',
        resource: 'ssh',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return reply.status(201).send(keys);
    },
  );

  typed.delete(
    '/api/host/network/ssh-keys/:index',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        params: z.object({ index: z.coerce.number().int().nonnegative() }),
        response: { 200: z.array(SshAuthorizedKeySchema) },
      },
    },
    async (request) => {
      const keys = deps.networkSecurity.removeSshKey(request.params.index);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.ssh.key.remove',
        resource: 'ssh',
        target: `line:${request.params.index}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return keys;
    },
  );

  typed.post(
    '/api/host/network/diagnostic',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: NetworkDiagnosticBodySchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) =>
      deps.networkSecurity.runDiagnostic(request.body.tool, request.body.target, request.body.port),
  );

  typed.get(
    '/api/host/network/ssh-identity',
    {
      schema: { response: { 200: VmSshIdentityResponseSchema } },
    },
    async () => deps.networkSecurity.getSshIdentity(),
  );

  typed.post(
    '/api/host/network/ssh-identity/generate',
    {
      preHandler: [requireSudoMiddleware],
      schema: { response: { 200: VmSshIdentityResponseSchema } },
    },
    async (request) => {
      const identity = await deps.networkSecurity.generateSshIdentity();
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.ssh.identity.generate',
        resource: 'ssh',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return identity;
    },
  );

  typed.post(
    '/api/host/network/known-hosts',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: AddKnownHostBodySchema,
        response: { 200: VmSshIdentityResponseSchema },
      },
    },
    async (request) => {
      const identity = await deps.networkSecurity.addKnownHost(request.body.host);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.ssh.known_hosts.add',
        resource: 'ssh',
        target: request.body.host,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return identity;
    },
  );

  typed.get(
    '/api/host/network/security-posture',
    {
      schema: { response: { 200: SecurityPostureResponseSchema } },
    },
    async () => deps.networkSecurity.getSecurityPosture(),
  );

  // --- APT SEARCH / INSTALL / REMOVE ---
  typed.get(
    '/api/host/packages/search',
    {
      schema: {
        querystring: z.object({ q: z.string().min(2).max(64) }),
        response: { 200: z.array(AptSearchItemSchema) },
      },
    },
    async (request) => deps.packagesPower.searchPackages(request.query.q),
  );

  typed.post(
    '/api/host/packages/install',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: AptPackagesBodySchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.packagesPower.installPackages(request.body.packages);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.apt.install',
        resource: 'apt',
        target: request.body.packages.join(','),
        elevated: true,
        status: res.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return res;
    },
  );

  typed.post(
    '/api/host/packages/remove',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: AptPackagesBodySchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) => {
      const res = await deps.packagesPower.removePackages(request.body.packages);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.apt.remove',
        resource: 'apt',
        target: request.body.packages.join(','),
        elevated: true,
        status: res.ok ? 'success' : 'error',
        ip: request.ip,
      });
      return res;
    },
  );

  // --- UFW TOGGLE, BAN IP & INTRUSÕES SSH / FAIL2BAN ---
  typed.post(
    '/api/host/network/ufw/toggle',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: UfwToggleBodySchema,
        response: { 200: UfwStatusSchema },
      },
    },
    async (request) => {
      const status = await deps.networkSecurity.toggleUfw(request.body.enabled);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: request.body.enabled ? 'host.ufw.enable' : 'host.ufw.disable',
        resource: 'ufw',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return status;
    },
  );

  typed.post(
    '/api/host/network/ufw/ban-ip',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: UfwBanIpBodySchema,
        response: { 200: UfwStatusSchema },
      },
    },
    async (request) => {
      const status = await deps.networkSecurity.banIpUfw(request.body.ip, request.body.comment);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.ufw.ban_ip',
        resource: 'ufw',
        target: request.body.ip,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return status;
    },
  );

  typed.get(
    '/api/host/network/intrusions',
    {
      schema: { response: { 200: SecurityIntrusionsResponseSchema } },
    },
    async () => deps.networkSecurity.getSecurityIntrusions(),
  );

  typed.post(
    '/api/host/network/fail2ban/ban',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: Fail2BanBanBodySchema },
    },
    async (request) => {
      await deps.networkSecurity.banFail2banIp(request.body.jail, request.body.ip);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.fail2ban.ban',
        resource: 'fail2ban',
        target: `${request.body.jail}:${request.body.ip}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/host/network/fail2ban/unban',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: Fail2BanUnbanBodySchema },
    },
    async (request) => {
      await deps.networkSecurity.unbanFail2banIp(request.body.jail, request.body.ip);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.fail2ban.unban',
        resource: 'fail2ban',
        target: `${request.body.jail}:${request.body.ip}`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  // --- SISTEMA, KERNEL (DMESG), SWAP, /ETC/HOSTS & ORACLE KEEP-ALIVE ---
  typed.get(
    '/api/host/system-info',
    {
      schema: { response: { 200: HostSystemInfoResponseSchema } },
    },
    async () => deps.hostSystem.getSystemInfo(),
  );

  typed.get(
    '/api/host/dmesg',
    {
      schema: {
        querystring: z.object({
          onlyErrors: z.enum(['true', 'false']).optional(),
          lines: z.coerce.number().int().min(20).max(500).default(200),
        }),
        response: { 200: DmesgResponseSchema },
      },
    },
    async (request) =>
      deps.hostSystem.getDmesg(request.query.onlyErrors === 'true', request.query.lines),
  );

  typed.put(
    '/api/host/system/hostname',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: UpdateHostnameBodySchema },
    },
    async (request) => {
      await deps.hostSystem.setHostname(request.body.hostname);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.system.hostname',
        resource: 'host',
        target: request.body.hostname,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.put(
    '/api/host/system/timezone',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: UpdateTimezoneBodySchema },
    },
    async (request) => {
      await deps.hostSystem.setTimezone(request.body.timezone);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.system.timezone',
        resource: 'host',
        target: request.body.timezone,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.put(
    '/api/host/system/hosts',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: UpdateHostsFileBodySchema },
    },
    async (request) => {
      await deps.hostSystem.saveHostsFile(request.body.content);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.system.hosts',
        resource: 'host',
        target: '/etc/hosts',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true };
    },
  );

  typed.post(
    '/api/host/system/swap',
    {
      preHandler: [requireSudoMiddleware],
      schema: { body: ResizeSwapBodySchema },
    },
    async (request) => {
      const message = await deps.hostSystem.resizeSwap(request.body.sizeGb);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: 'host.system.swap',
        resource: 'host',
        target: `${request.body.sizeGb}GB`,
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return { ok: true, message };
    },
  );

  typed.post(
    '/api/host/system/keepalive',
    {
      preHandler: [requireSudoMiddleware],
      schema: {
        body: KeepAliveActionBodySchema,
        response: { 200: OracleKeepAliveControlSchema },
      },
    },
    async (request) => {
      const updated = await deps.hostSystem.controlKeepAlive(request.body.action);
      await deps.audit.record({
        actorEmail: request.actor!.email,
        action: `host.keepalive.${request.body.action}`,
        resource: 'keepalive',
        target: 'kube-system/oracle-keepalive',
        elevated: true,
        status: 'success',
        ip: request.ip,
      });
      return updated;
    },
  );
}
