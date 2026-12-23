import type { K8sPod, K8sWorkload, ProjectNamespaceSummary } from '@vmcontrol/shared';

export type ProjectState = 'healthy' | 'attention' | 'down' | 'stopped' | 'empty';
export type ProjectFilter = 'all' | 'online' | 'problem' | 'stopped';

const ENVIRONMENTS = ['prod', 'qa', 'hml', 'staging', 'dev', 'test'];

const FILTER_STATES: Record<Exclude<ProjectFilter, 'all'>, ProjectState[]> = {
  online: ['healthy', 'attention'],
  problem: ['attention', 'down'],
  stopped: ['stopped', 'empty'],
};

const STATE_ORDER: ProjectState[] = ['down', 'attention', 'healthy', 'stopped', 'empty'];

export function countReadyPods(project: ProjectNamespaceSummary): number {
  return project.pods.filter((p) => p.phase === 'Running' && p.ready).length;
}

/** Pods ativos (exclui Jobs já concluídos com phase === 'Succeeded'). */
export function countActivePods(project: ProjectNamespaceSummary): number {
  return project.pods.filter((p) => p.phase !== 'Succeeded').length;
}

export function getProjectState(project: ProjectNamespaceSummary): ProjectState {
  if (countReadyPods(project) > 0) return project.healthy ? 'healthy' : 'attention';
  const shouldRun = project.workloads.some((w) => w.kind !== 'cronjob' && w.desiredReplicas > 0);
  if (shouldRun || !project.healthy) return 'down';
  return project.workloads.length === 0 && project.pods.length === 0 ? 'empty' : 'stopped';
}

export function matchesFilter(state: ProjectState, filter: ProjectFilter): boolean {
  return filter === 'all' || FILTER_STATES[filter].includes(state);
}

/** Separa `app-qa` em `{ name: 'app', env: 'qa' }`; sem sufixo conhecido, `env: null`. */
export function splitNamespace(namespace: string): { name: string; env: string | null } {
  const cut = namespace.lastIndexOf('-');
  const suffix = namespace.slice(cut + 1);
  if (cut > 0 && ENVIRONMENTS.includes(suffix)) {
    return { name: namespace.slice(0, cut), env: suffix };
  }
  return { name: namespace, env: null };
}

export function getProjectHosts(project: ProjectNamespaceSummary): string[] {
  const hosts = project.ingresses.flatMap((i) => i.hosts).filter((h) => h && !h.includes('*'));
  return [...new Set(hosts)].sort((a, b) => a.length - b.length || a.localeCompare(b));
}

export function isRunner(workload: K8sWorkload): boolean {
  return [workload.name, ...workload.containers.map((c) => c.image)].some((text) =>
    /(gitlab|github|actions)-runner/i.test(text),
  );
}

export function matchesSearch(project: ProjectNamespaceSummary, search: string): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  return [
    project.namespace,
    ...project.workloads.flatMap((w) => [w.name, ...w.containers.map((c) => c.image)]),
    ...project.ingresses.flatMap((i) => i.hosts),
  ].some((text) => text.toLowerCase().includes(q));
}

export function sortProjects(projects: ProjectNamespaceSummary[]): ProjectNamespaceSummary[] {
  return [...projects].sort(
    (a, b) =>
      STATE_ORDER.indexOf(getProjectState(a)) - STATE_ORDER.indexOf(getProjectState(b)) ||
      a.namespace.localeCompare(b.namespace),
  );
}

const POD_OWNER: Record<K8sWorkload['kind'], string> = {
  deployment: 'ReplicaSet',
  statefulset: 'StatefulSet',
  daemonset: 'DaemonSet',
  cronjob: 'Job',
};

export function getWorkloadPods(project: ProjectNamespaceSummary, workload: K8sWorkload): K8sPod[] {
  return project.pods.filter((pod) => {
    if (pod.ownerKind !== POD_OWNER[workload.kind]) return false;
    const owner = pod.ownerName ?? '';
    const suffixed = workload.kind === 'deployment' || workload.kind === 'cronjob';
    return (suffixed ? owner.replace(/-[^-]+$/, '') : owner) === workload.name;
  });
}

export function getLoosePods(project: ProjectNamespaceSummary): K8sPod[] {
  const owned = new Set(
    project.workloads.flatMap((w) => getWorkloadPods(project, w).map((p) => p.name)),
  );
  return project.pods.filter((p) => !owned.has(p.name));
}

export function shortImage(image: string, workloadName: string): string {
  const [path = ''] = image.split('@');
  const last = path.slice(path.lastIndexOf('/') + 1);
  const cut = last.indexOf(':');
  const repo = cut < 0 ? last : last.slice(0, cut);
  const rawTag = cut < 0 ? 'latest' : last.slice(cut + 1);
  const tag = /^[0-9a-f]{9,}$/i.test(rawTag) ? rawTag.slice(0, 8) : rawTag;
  return workloadName.includes(repo) ? tag : `${repo} ${tag}`;
}

const MEMORY_UNITS: Record<string, number> = { Ki: 1 / 1024, Mi: 1, Gi: 1024 };

export function parseMemoryMb(usage: string | null): number {
  const match = /^([\d.]+)(Ki|Mi|Gi)$/.exec(usage ?? '');
  return match ? Number(match[1]) * MEMORY_UNITS[match[2]!]! : 0;
}

export function sumMemoryMb(pods: K8sPod[]): number {
  return pods.reduce((sum, p) => sum + parseMemoryMb(p.memUsage), 0);
}
