import { randomUUID } from 'node:crypto';
import type { K8sStartRun, K8sWorkloadRef, StartWorkloadBody } from '@vmcontrol/shared';
import { NotFoundError, ValidationError } from '../../domain/errors/app-error.js';
import { workloadId, type K8sDependencyService } from './k8s-dependency.service.js';
import type { K8sWorkloadService } from './k8s-workload.service.js';

export interface StartEvent {
  action: 'k8s.workload.scale' | 'k8s.workload.restart' | 'k8s.pvc.create';
  resource: string;
  target: string;
  status: 'success' | 'error';
  metadata: Record<string, unknown>;
}

interface Step {
  label: string;
  run: (progress: (detail: string) => void) => Promise<void>;
}

const KEEP_FINISHED_MS = 10 * 60_000;

/** Liga dependências paradas em ordem e só então o serviço alvo. Segue em background. */
export class K8sStartService {
  private readonly runs = new Map<string, K8sStartRun>();
  private readonly activeTargets = new Set<string>();

  constructor(
    private readonly dependencies: Pick<K8sDependencyService, 'plan' | 'readiness' | 'createDisk'>,
    private readonly workloads: Pick<K8sWorkloadService, 'scaleWorkload' | 'restartWorkload'>,
    private readonly timing = { pollMs: 2_000, timeoutMs: 180_000 },
  ) {}

  get(id: string): K8sStartRun {
    const run = this.runs.get(id);
    if (!run) throw new NotFoundError('Esta partida não existe mais. Confira a situação na lista.');
    return run;
  }

  async start(
    target: K8sWorkloadRef,
    body: StartWorkloadBody,
    onEvent: (event: StartEvent) => Promise<void>,
  ): Promise<K8sStartRun> {
    const targetId = workloadId(target);
    if (this.activeTargets.has(targetId)) throw new ValidationError(`${target.name} já está subindo.`);
    this.activeTargets.add(targetId);

    try {
      const plan = await this.dependencies.plan(target);
      const chosen = new Set(body.dependencies.map(workloadId));
      const planned = new Set(plan.dependencies.map(workloadId));
      for (const id of chosen) {
        if (!planned.has(id)) {
          throw new ValidationError(`${id} não é uma dependência parada de ${target.name}.`);
        }
      }
      const disks = body.disks.map((disk) => {
        const item = plan.missing.find(
          (m) => m.kind === 'pvc' && m.namespace === disk.namespace && m.name === disk.name,
        );
        if (!item) {
          throw new ValidationError(`O disco ${disk.name} já existe ou não é usado por ${target.name}.`);
        }
        return { ...disk, requiredBy: item.requiredBy };
      });

      const steps: Step[] = [];
      const audited = async (event: Omit<StartEvent, 'status'>, work: () => Promise<void>) => {
        try {
          await work();
        } catch (err) {
          await onEvent({ ...event, status: 'error' });
          throw err;
        }
        await onEvent({ ...event, status: 'success' });
      };

      for (const disk of disks) {
        steps.push({
          label: `Criar disco ${disk.name} (${disk.sizeGi} GB)`,
          run: () =>
            audited(
              {
                action: 'k8s.pvc.create',
                resource: 'pvc',
                target: `${disk.namespace}/${disk.name}`,
                metadata: { sizeGi: disk.sizeGi, startedFor: target.name },
              },
              () => this.dependencies.createDisk(disk.namespace, disk.name, disk.sizeGi),
            ),
        });
      }

      for (const dep of plan.dependencies) {
        const selected = chosen.has(workloadId(dep));
        const gotDisk = disks.some((d) => d.namespace === dep.namespace && d.requiredBy === dep.name);
        if (!selected && !(gotDisk && dep.state === 'unhealthy')) continue;
        steps.push({
          label: dep.state === 'stopped' ? `Ligar ${dep.name}` : `Esperar ${dep.name}`,
          run: async (progress) => {
            if (dep.state === 'stopped') {
              await audited(
                {
                  action: 'k8s.workload.scale',
                  resource: dep.kind,
                  target: `${dep.namespace}/${dep.name}`,
                  metadata: { replicas: 1, startedFor: target.name },
                },
                () => this.workloads.scaleWorkload(dep.kind, dep.namespace, dep.name, 1),
              );
            }
            await this.waitReady(dep, progress);
          },
        });
      }

      if (body.action !== 'none') {
        const restart = body.action === 'restart';
        steps.push({
          label: `${restart ? 'Reiniciar' : 'Ligar'} ${target.name}`,
          run: () =>
            audited(
              {
                action: restart ? 'k8s.workload.restart' : 'k8s.workload.scale',
                resource: target.kind,
                target: `${target.namespace}/${target.name}`,
                metadata: restart ? {} : { replicas: body.replicas },
              },
              () =>
                restart
                  ? this.workloads.restartWorkload(target.kind, target.namespace, target.name)
                  : this.workloads.scaleWorkload(target.kind, target.namespace, target.name, body.replicas!),
            ),
        });
      }

      const run: K8sStartRun = {
        id: randomUUID(),
        status: 'running',
        steps: steps.map((s) => ({ label: s.label, status: 'pending', detail: null })),
      };
      this.runs.set(run.id, run);
      void this.execute(run, steps).finally(() => {
        this.activeTargets.delete(targetId);
        setTimeout(() => this.runs.delete(run.id), KEEP_FINISHED_MS).unref();
      });
      return run;
    } catch (err) {
      this.activeTargets.delete(targetId);
      throw err;
    }
  }

  private async execute(run: K8sStartRun, steps: Step[]): Promise<void> {
    for (const [i, step] of steps.entries()) {
      const view = run.steps[i]!;
      view.status = 'running';
      try {
        await step.run((detail) => {
          view.detail = detail;
        });
        view.status = 'done';
        view.detail = null;
      } catch (err) {
        view.status = 'failed';
        view.detail = err instanceof Error ? err.message : 'Falha inesperada.';
        run.status = 'failed';
        return;
      }
    }
    run.status = 'done';
  }

  private async waitReady(ref: K8sWorkloadRef, progress: (detail: string) => void): Promise<void> {
    const deadline = Date.now() + this.timing.timeoutMs;
    let readyChecks = 0;
    let problem: string | null = null;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, this.timing.pollMs));
      try {
        const state = await this.dependencies.readiness(ref);
        readyChecks = state.ready ? readyChecks + 1 : 0;
        if (readyChecks >= 2) return;
        problem = state.problem;
        progress(state.ready ? 'Confirmando' : (problem ?? 'Esperando ficar pronto'));
      } catch {
        progress('Sem resposta do cluster, tentando de novo');
      }
    }
    throw new Error(
      `${ref.name} não ficou pronto em ${Math.round(this.timing.timeoutMs / 60_000)} min${problem ? `: ${problem}` : ''}.`,
    );
  }
}
