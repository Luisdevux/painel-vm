import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  AddSshKeyBodySchema,
  AddUfwRuleBodySchema,
  AptActionBodySchema,
  AptStatusResponseSchema,
  CommandOutputResponseSchema,
  CreateCronJobBodySchema,
  CronListResponseSchema,
  CronRunResultSchema,
  JournalQuerySchema,
  JournalResponseSchema,
  NetworkDiagnosticBodySchema,
  NetworkOverviewResponseSchema,
  ProcessListResponseSchema,
  RebootHostBodySchema,
  SignalProcessBodySchema,
  SshAuthorizedKeySchema,
  SystemdActionBodySchema,
  SystemdUnitSchema,
  ToggleCronJobBodySchema,
  UfwStatusSchema,
} from '@vmcontrol/shared';
import type { AuditService } from '../../application/audit/audit.service.js';
import type { CronService } from '../../application/host/cron.service.js';
import type { NetworkSecurityService } from '../../application/host/network-security.service.js';
import type { PackagesPowerService } from '../../application/host/packages-power.service.js';
import type { ProcessService } from '../../application/host/process.service.js';
import type { SystemdService } from '../../application/host/systemd.service.js';
import { requireSudoMiddleware } from '../middlewares/auth.middleware.js';

export interface HostRoutesDeps {
  processes: ProcessService;
  systemd: SystemdService;
  cron: CronService;
  packagesPower: PackagesPowerService;
  networkSecurity: NetworkSecurityService;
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
      preHandler: [requireSudoMiddleware],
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
      schema: {
        body: NetworkDiagnosticBodySchema,
        response: { 200: CommandOutputResponseSchema },
      },
    },
    async (request) => deps.networkSecurity.runDiagnostic(request.body.tool, request.body.target),
  );
}
