import { execFile, spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import { StringDecoder } from 'node:string_decoder';
import type { FastifyInstance } from 'fastify';
import type { AuditService } from '../../application/audit/audit.service.js';
import { assertSafeAptPackageName } from '../../domain/policies/host-validators.js';
import { buildSafeSubprocessEnv } from '../../infrastructure/os/command-runner.js';

export interface HostPackagesWsDeps {
  audit: AuditService;
}

let activeAptOperation = false;

interface StepCmd {
  label: string;
  bin: string;
  args: string[];
}

export async function registerHostPackagesWs(
  app: FastifyInstance,
  deps: HostPackagesWsDeps,
): Promise<void> {
  app.get('/api/host/packages/stream', { websocket: true }, async (socket, request) => {
    const sendJson = (payload: unknown) => {
      if (socket.readyState !== 1) return;
      try {
        socket.send(JSON.stringify(payload));
      } catch {
        // noop
      }
    };

    if (!request.actor?.sudoActive) {
      sendJson({
        type: 'error',
        code: 'SUDO_REQUIRED',
        message: 'Ações APT exigem desbloqueio do Modo Elevado (PIN).',
      });
      socket.close(4003, 'SUDO_REQUIRED');
      return;
    }

    if (activeAptOperation) {
      sendJson({
        type: 'error',
        message: 'Já existe uma operação APT em andamento. Aguarde a conclusão.',
      });
      socket.close(1008, 'APT_BUSY');
      return;
    }

    activeAptOperation = true;
    try {
      const q = request.query as { action?: string; packages?: string };
      const action = (q.action ?? '').trim();
      const rawPackages = (q.packages ?? '')
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);

      const steps: StepCmd[] = [];
      const aptOpts = [
        '-o',
        'Dpkg::Options::=--force-confdef',
        '-o',
        'Dpkg::Options::=--force-confold',
    ];

    try {
      const aptEnvArgs = ['-n', '--', 'env', 'DEBIAN_FRONTEND=noninteractive', 'NEEDRESTART_MODE=l', 'apt-get'];
      if (action === 'update') {
        steps.push({ label: 'apt-get update', bin: 'sudo', args: [...aptEnvArgs, 'update'] });
      } else if (action === 'upgrade') {
        steps.push({
          label: 'apt-get upgrade',
          bin: 'sudo',
          args: [...aptEnvArgs, '-y', ...aptOpts, 'upgrade'],
        });
      } else if (action === 'autoremove') {
        steps.push({
          label: 'apt-get autoremove',
          bin: 'sudo',
          args: [...aptEnvArgs, '-y', 'autoremove'],
        });
      } else if (action === 'clean') {
        steps.push({ label: 'apt-get clean', bin: 'sudo', args: [...aptEnvArgs, 'clean'] });
      } else if (action === 'fix-broken') {
        steps.push({
          label: 'apt-get -y -f install',
          bin: 'sudo',
          args: [...aptEnvArgs, '-y', ...aptOpts, '-f', 'install'],
        });
      } else if (action === 'install') {
        if (rawPackages.length === 0 || rawPackages.length > 10) {
          throw new Error('Informe entre 1 e 10 pacotes para instalar.');
        }
        const safe = rawPackages.map((p) => assertSafeAptPackageName(p, 'install'));
        steps.push({
          label: `apt-get install ${safe.join(' ')}`,
          bin: 'sudo',
          args: [...aptEnvArgs, 'install', '-y', ...aptOpts, ...safe],
        });
      } else if (action === 'remove') {
        if (rawPackages.length === 0 || rawPackages.length > 10) {
          throw new Error('Informe entre 1 e 10 pacotes para remover.');
        }
        const safe = rawPackages.map((p) => assertSafeAptPackageName(p, 'remove'));
        steps.push({
          label: `apt-get remove ${safe.join(' ')}`,
          bin: 'sudo',
          args: [...aptEnvArgs, 'remove', '-y', ...safe],
        });
      } else if (action === 'install-docker') {
        steps.push(
          { label: 'apt-get update', bin: 'sudo', args: [...aptEnvArgs, 'update'] },
          {
            label: 'apt-get install docker.io docker-compose-v2',
            bin: 'sudo',
            args: [...aptEnvArgs, 'install', '-y', ...aptOpts, 'docker.io', 'docker-compose-v2'],
          },
          {
            label: 'systemctl enable --now docker',
            bin: 'sudo',
            args: ['-n', '--', 'systemctl', 'enable', '--now', 'docker'],
          },
        );
        const rawUser = (() => {
          try {
            return os.userInfo().username;
          } catch {
            return process.env.USER ?? '';
          }
        })();
        if (rawUser && rawUser !== 'root' && /^[a-z_][a-z0-9_-]*[$]?$/.test(rawUser)) {
          steps.push({
            label: `usermod -aG docker ${rawUser}`,
            bin: 'sudo',
            args: ['-n', '--', 'usermod', '-aG', 'docker', rawUser],
          });
        }
      } else {
        throw new Error(`Ação APT desconhecida: ${action}`);
      }
    } catch (err) {
      sendJson({ type: 'error', message: err instanceof Error ? err.message : 'Parâmetros inválidos.' });
      socket.close(1008, 'INVALID_PARAMS');
      return;
    }

    await deps.audit.record({
      actorEmail: request.actor.email,
      action: `host.apt.stream.${action}`,
      resource: 'apt',
      target: rawPackages.join(',') || action,
      elevated: true,
      status: 'success',
      ip: request.ip,
    });

    if (process.platform !== 'linux') {
      sendJson({ type: 'output', data: `[dev] Simulando stream APT: ${steps.map((s) => s.label).join(' && ')}\n` });
      sendJson({ type: 'exit', code: 0, ok: true });
      socket.close(1000, 'DONE');
      return;
    }

    let closed = false;
    let currentChild: ChildProcess | null = null;

    socket.on('close', () => {
      closed = true;
      // Não matamos dpkg no meio de uma instalação para não corromper o banco de pacotes;
      // apenas paramos de enviar dados ao socket encerrado.
    });

    const STEP_TIMEOUT_MS = 10 * 60 * 1000;
    const runStep = (step: StepCmd): Promise<number> =>
      new Promise((resolve) => {
        let settled = false;
        const done = (code: number) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutHandle);
          if (currentChild === child) currentChild = null;
          resolve(code);
        };
        sendJson({ type: 'output', data: `\n==> ${step.label}\n` });
        const child = spawn(step.bin, step.args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
            HOME: process.env.HOME ?? os.homedir(),
            LANG: 'C.UTF-8',
            DEBIAN_FRONTEND: 'noninteractive',
            NEEDRESTART_MODE: 'l',
          },
        });
        currentChild = child;
        const timeoutHandle = setTimeout(() => {
          if (child.pid) {
            execFile(
              'sudo',
              ['-n', '--', 'kill', '-TERM', String(child.pid)],
              { timeout: 3000, env: buildSafeSubprocessEnv() },
              () => undefined,
            );
          }
          try {
            child.kill('SIGTERM');
          } catch {
            // noop
          }
          if (!closed) {
            sendJson({ type: 'output', data: '\n⚠️ Tempo limite da etapa APT excedido (10 min).\n' });
          }
          done(124);
        }, STEP_TIMEOUT_MS);
        timeoutHandle.unref();
        const outDec = new StringDecoder('utf8');
        const errDec = new StringDecoder('utf8');

        child.stdout?.on('data', (chunk: Buffer) => {
          if (closed) return;
          const text = outDec.write(chunk);
          if (text) sendJson({ type: 'output', data: text });
        });
        child.stderr?.on('data', (chunk: Buffer) => {
          if (closed) return;
          const text = errDec.write(chunk);
          if (text) sendJson({ type: 'output', data: text });
        });
        child.on('error', (err) => {
          if (!closed) sendJson({ type: 'output', data: `Erro: ${err.message}\n` });
          done(1);
        });
        child.on('close', (code) => {
          const r1 = outDec.end();
          const r2 = errDec.end();
          if (!closed && r1) sendJson({ type: 'output', data: r1 });
          if (!closed && r2) sendJson({ type: 'output', data: r2 });
          done(code ?? 1);
        });
      });

    let lastCode = 0;
    for (const step of steps) {
      lastCode = await runStep(step);
      if (lastCode !== 0) break;
    }
    if (action === 'install-docker' && lastCode === 0 && !closed) {
      sendJson({
        type: 'output',
        data: '\n✅ Docker Engine instalado! Nota: reinicie o serviço do painel em Systemd (ou aguarde) para aplicar o novo grupo docker ao processo.\n',
      });
    }
    if (!closed) {
      sendJson({ type: 'exit', code: lastCode, ok: lastCode === 0 });
      socket.close(1000, 'DONE');
    }
    } finally {
      activeAptOperation = false;
    }
  });
}
