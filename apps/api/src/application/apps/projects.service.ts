import type { ProjectNamespaceSummary, ProjectsOverview } from '@vmcontrol/shared';
import type { K8sClusterService } from '../k8s/k8s-cluster.service.js';
import type { K8sConfigNetworkService } from '../k8s/k8s-config-network.service.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';

/**
 * Hub Dinâmico de Projetos & CI/CD: descobre automaticamente todos os namespaces de aplicação
 * (não-sistema) no cluster K3s, sem nomes de projetos/domínios chumbados.
 */
export class ProjectsService {
  constructor(
    private readonly cluster: K8sClusterService,
    private readonly workloads: K8sWorkloadService,
    private readonly configNet: K8sConfigNetworkService,
  ) {}

  async getOverview(): Promise<ProjectsOverview> {
    const clusterOverview = await this.cluster.getOverview();
    if (!clusterOverview.connected) {
      return {
        connected: false,
        error: clusterOverview.error,
        projects: [],
        totals: {
          projects: 0,
          workloads: 0,
          runningPods: 0,
          totalPods: 0,
          ingresses: 0,
          runners: 0,
        },
      };
    }

    const [allWorkloads, allPods, allIngresses, allServices] = await Promise.all([
      this.workloads.listWorkloads(),
      this.workloads.listPods(),
      this.configNet.listIngresses(),
      this.configNet.listServices(),
    ]);

    const appNamespaces = clusterOverview.namespaces.filter((ns) => !ns.isSystem);
    const projects: ProjectNamespaceSummary[] = appNamespaces.map((ns) => {
      const nsWorkloads = allWorkloads.filter((w) => w.namespace === ns.name);
      const nsPods = allPods.filter((p) => p.namespace === ns.name);
      const nsIngresses = allIngresses.filter((i) => i.namespace === ns.name);
      const nsServices = allServices.filter((s) => s.namespace === ns.name);

      const hasGitLabRunner = nsWorkloads.some((w) =>
        w.containers.some((c) => c.image.toLowerCase().includes('gitlab-runner')),
      );

      const activeWorkloads = nsWorkloads.filter((w) => w.kind !== 'cronjob' && w.desiredReplicas > 0);
      const hasFailingPod = nsPods.some(
        (p) =>
          p.phase === 'Failed' ||
          p.phase === 'Unknown' ||
          p.containers.some(
            (c) =>
              c.reason === 'CrashLoopBackOff' ||
              c.reason === 'ImagePullBackOff' ||
              c.reason === 'ErrImagePull' ||
              c.reason === 'OOMKilled',
          ),
      );
      const workloadsReady =
        activeWorkloads.length === 0
          ? nsPods.every((p) => p.phase === 'Running' || p.phase === 'Succeeded')
          : activeWorkloads.every((w) => w.readyReplicas >= w.desiredReplicas);
      const healthy = workloadsReady && !hasFailingPod;

      return {
        namespace: ns.name,
        status: ns.status,
        createdAt: ns.createdAt,
        healthy,
        hasGitLabRunner,
        workloads: nsWorkloads,
        pods: nsPods,
        ingresses: nsIngresses,
        services: nsServices,
      };
    });

    const totals = {
      projects: projects.length,
      workloads: projects.reduce((sum, p) => sum + p.workloads.length, 0),
      runningPods: projects.reduce(
        (sum, p) => sum + p.pods.filter((pod) => pod.phase === 'Running' && pod.ready).length,
        0,
      ),
      totalPods: projects.reduce((sum, p) => sum + p.pods.length, 0),
      ingresses: projects.reduce((sum, p) => sum + p.ingresses.length, 0),
      runners: projects.filter((p) => p.hasGitLabRunner).length,
    };

    return {
      connected: true,
      error: null,
      projects,
      totals,
    };
  }
}
