import type {
  ApplyImageUpdateBody,
  ApplyImageUpdateResult,
  ImageUpdateItem,
  ImageUpdatesOverview,
  ImageUpdateStatus,
} from '@vmcontrol/shared';
import { ValidationError } from '../../domain/errors/app-error.js';
import { assertValidDockerId, assertValidDockerImageTarget } from '../../domain/policies/docker-validators.js';
import { assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import type { DockerEngineClient } from '../../infrastructure/docker/docker-client.js';
import type { K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import {
  fetchRemoteManifestDigest,
  normalizeSha256Digest,
  parseImageReference,
  type RemoteManifestResult,
} from '../../infrastructure/registry/oci-registry.client.js';
import type { DockerService } from '../docker/docker.service.js';
import type { K8sWorkloadService } from '../k8s/k8s-workload.service.js';

interface DiscoveredWorkloadImage {
  id: string;
  source: 'k3s' | 'docker';
  workloadName: string;
  namespace: string | null;
  workloadKind: 'deployment' | 'statefulset' | 'daemonset' | 'container';
  containerName: string;
  image: string;
  localDigest: string | null;
  imagePullPolicy?: string | null;
}

interface RawDockerContainerSummary {
  Id: string;
  Names?: string[];
  Image?: string;
  ImageID?: string;
  State?: string;
}

interface RawDockerImageSummary {
  Id: string;
  RepoDigests?: string[] | null;
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutos
const REGISTRY_CONCURRENCY = 4;

export class ImageUpdatesService {
  private readonly cache = new Map<string, { tsMs: number; overview: ImageUpdatesOverview }>();
  private readonly inFlight = new Map<string, Promise<ImageUpdatesOverview>>();

  constructor(
    private readonly k8sProvider: K8sClientProvider,
    private readonly k8sWorkloads: K8sWorkloadService,
    private readonly dockerClient: DockerEngineClient,
    private readonly dockerService: DockerService,
  ) {}

  clearCache(): void {
    this.cache.clear();
  }

  async getOverview(opts?: {
    force?: boolean;
    includeSystem?: boolean;
  }): Promise<ImageUpdatesOverview> {
    const includeSystem = Boolean(opts?.includeSystem);
    const cacheKey = includeSystem ? 'all' : 'user';
    const now = Date.now();

    if (!opts?.force) {
      const hit = this.cache.get(cacheKey);
      if (hit && now - hit.tsMs < CACHE_TTL_MS) {
        return { ...hit.overview, cached: true };
      }
    }

    const existing = this.inFlight.get(cacheKey);
    if (existing) return existing;

    const task = this.scanAll(includeSystem)
      .then((overview) => {
        this.cache.set(cacheKey, { tsMs: Date.now(), overview });
        return overview;
      })
      .finally(() => {
        this.inFlight.delete(cacheKey);
      });

    this.inFlight.set(cacheKey, task);
    return task;
  }

  private async discoverK3sImages(includeSystem: boolean): Promise<DiscoveredWorkloadImage[]> {
    if (!this.k8sProvider.isAvailable()) return [];
    const { core, apps } = this.k8sProvider.requireClients();

    try {
      const [depsRes, stsRes, dsRes, podsRes] = await Promise.all([
        apps.listDeploymentForAllNamespaces(),
        apps.listStatefulSetForAllNamespaces(),
        apps.listDaemonSetForAllNamespaces(),
        core.listPodForAllNamespaces(),
      ]);

      // Mapeia (namespace + containerImage) -> digest em execução nos Pods
      const runningDigestByNsImage = new Map<string, string>();
      const runningDigestByNsContainer = new Map<string, string>();
      for (const pod of podsRes.items ?? []) {
        const ns = pod.metadata?.namespace ?? 'default';
        for (const cs of pod.status?.containerStatuses ?? []) {
          const digest = normalizeSha256Digest(cs.imageID);
          if (!digest) continue;
          if (cs.image) {
            runningDigestByNsImage.set(`${ns}|${cs.image}`, digest);
          }
          if (cs.name) {
            runningDigestByNsContainer.set(`${ns}|${cs.name}|${cs.image}`, digest);
          }
        }
      }

      const out: DiscoveredWorkloadImage[] = [];

      const collect = (
        kind: 'deployment' | 'statefulset' | 'daemonset',
        ns: string,
        name: string,
        containers?: Array<{ name: string; image?: string; imagePullPolicy?: string }>,
      ) => {
        if (!includeSystem && ns === 'kube-system') return;
        for (const c of containers ?? []) {
          const image = c.image?.trim();
          if (!image) continue;
          const localDigest =
            runningDigestByNsContainer.get(`${ns}|${c.name}|${image}`) ??
            runningDigestByNsImage.get(`${ns}|${image}`) ??
            null;
          out.push({
            id: `k3s:${ns}/${kind}/${name}:${c.name}`,
            source: 'k3s',
            workloadName: name,
            namespace: ns,
            workloadKind: kind,
            containerName: c.name,
            image,
            localDigest,
            imagePullPolicy: c.imagePullPolicy ?? null,
          });
        }
      };

      for (const d of depsRes.items ?? []) {
        collect(
          'deployment',
          d.metadata?.namespace ?? 'default',
          d.metadata?.name ?? 'unknown',
          d.spec?.template?.spec?.containers,
        );
      }
      for (const s of stsRes.items ?? []) {
        collect(
          'statefulset',
          s.metadata?.namespace ?? 'default',
          s.metadata?.name ?? 'unknown',
          s.spec?.template?.spec?.containers,
        );
      }
      for (const ds of dsRes.items ?? []) {
        collect(
          'daemonset',
          ds.metadata?.namespace ?? 'default',
          ds.metadata?.name ?? 'unknown',
          ds.spec?.template?.spec?.containers,
        );
      }

      return out;
    } catch {
      return [];
    }
  }

  private async discoverDockerImages(): Promise<DiscoveredWorkloadImage[]> {
    if (!this.dockerClient.hasSocketFile()) return [];
    try {
      const [containers, images] = await Promise.all([
        this.dockerClient.requestJson<RawDockerContainerSummary[]>({
          path: '/containers/json?all=0',
          timeoutMs: 8_000,
        }),
        this.dockerClient.requestJson<RawDockerImageSummary[]>({
          path: '/images/json?all=0',
          timeoutMs: 8_000,
        }),
      ]);

      const digestByImageId = new Map<string, string>();
      for (const img of images) {
        const firstDigest = (img.RepoDigests ?? [])
          .map((rd) => normalizeSha256Digest(rd))
          .find((d): d is string => Boolean(d));
        if (firstDigest) {
          digestByImageId.set(img.Id, firstDigest);
        }
      }

      return containers
        .filter((c) => Boolean(c.Image))
        .map((c) => {
          const name = (c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\//, '');
          const localDigest = c.ImageID ? (digestByImageId.get(c.ImageID) ?? null) : null;
          return {
            id: `docker:${c.Id.slice(0, 12)}`,
            source: 'docker' as const,
            workloadName: name,
            namespace: null,
            workloadKind: 'container' as const,
            containerName: name,
            image: c.Image!,
            localDigest,
          };
        });
    } catch {
      return [];
    }
  }

  private async scanAll(includeSystem: boolean): Promise<ImageUpdatesOverview> {
    const checkedAt = new Date().toISOString();
    const [k3sDiscovered, dockerDiscovered] = await Promise.all([
      this.discoverK3sImages(includeSystem),
      this.discoverDockerImages(),
    ]);
    const discovered = [...k3sDiscovered, ...dockerDiscovered];

    // Deduplica consultas de registry por imagem + localDigest
    const uniqueRefs = new Map<
      string,
      { image: string; localDigest: string | null }
    >();
    for (const item of discovered) {
      const parsed = parseImageReference(item.image);
      if (parsed.pinnedDigest || parsed.isLocalOnly) continue;
      const key = `${item.image}|${item.localDigest ?? ''}`;
      if (!uniqueRefs.has(key)) {
        uniqueRefs.set(key, { image: item.image, localDigest: item.localDigest });
      }
    }

    const remoteResults = new Map<string, RemoteManifestResult>();
    const entries = Array.from(uniqueRefs.entries());
    let cursor = 0;

    const worker = async () => {
      while (cursor < entries.length) {
        const idx = cursor++;
        const entry = entries[idx];
        if (!entry) break;
        const [key, val] = entry;
        const parsed = parseImageReference(val.image);
        const res = await fetchRemoteManifestDigest(parsed, {
          localDigest: val.localDigest,
        });
        remoteResults.set(key, res);
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(REGISTRY_CONCURRENCY, entries.length) }, () => worker()),
    );

    const items: ImageUpdateItem[] = discovered.map((d) => {
      const ref = parseImageReference(d.image);
      let status: ImageUpdateStatus = 'unknown';
      let remoteDigest: string | null = null;
      let error: string | null = null;

      if (ref.pinnedDigest) {
        status = 'pinned_digest';
        remoteDigest = ref.pinnedDigest;
      } else if (ref.isLocalOnly) {
        status = 'local_only';
      } else {
        const key = `${d.image}|${d.localDigest ?? ''}`;
        const remote = remoteResults.get(key);
        if (remote?.error) {
          status = 'error';
          error = remote.error;
        } else if (remote?.digest) {
          remoteDigest = remote.digest;
          if (!d.localDigest) {
            status = 'unknown';
          } else if (
            d.localDigest === remote.digest ||
            remote.archDigests.includes(d.localDigest)
          ) {
            status = 'up_to_date';
          } else {
            status = 'update_available';
          }
        }
      }

      const canApply =
        status === 'update_available' &&
        !(d.source === 'k3s' && d.namespace === 'kube-system');

      let applyHint: string | null = null;
      if (canApply) {
        if (d.source === 'k3s') {
          applyHint =
            d.imagePullPolicy === 'IfNotPresent'
              ? 'Rollout restart (nota: imagePullPolicy=IfNotPresent pode exigir tag nova ou Always)'
              : 'Rollout restart no K3s para baixar o novo digest';
        } else {
          applyHint = 'Baixar nova imagem (docker pull) para recriação do container';
        }
      }

      return {
        id: d.id,
        source: d.source,
        workloadName: d.workloadName,
        namespace: d.namespace,
        workloadKind: d.workloadKind,
        containerName: d.containerName,
        image: d.image,
        registry: ref.registry,
        repository: ref.repository,
        tag: ref.tag,
        localDigest: d.localDigest,
        remoteDigest,
        status,
        canApply,
        applyHint,
        error,
        checkedAt,
      };
    });

    // Ordena atualizações disponíveis primeiro
    const priority: Record<ImageUpdateStatus, number> = {
      update_available: 0,
      error: 1,
      unknown: 2,
      up_to_date: 3,
      pinned_digest: 4,
      local_only: 5,
    };
    items.sort(
      (a, b) => priority[a.status] - priority[b.status] || a.workloadName.localeCompare(b.workloadName),
    );

    const summary = {
      total: items.length,
      updatesAvailable: items.filter((i) => i.status === 'update_available').length,
      upToDate: items.filter((i) => i.status === 'up_to_date').length,
      unknown: items.filter(
        (i) => i.status === 'unknown' || i.status === 'pinned_digest' || i.status === 'local_only',
      ).length,
      errors: items.filter((i) => i.status === 'error').length,
    };

    return {
      checkedAt,
      cached: false,
      includeSystem,
      summary,
      items,
    };
  }

  async applyUpdate(body: ApplyImageUpdateBody): Promise<ApplyImageUpdateResult> {
    if (body.source === 'k3s') {
      if (!body.namespace) {
        throw new ValidationError('Namespace K8s obrigatório para atualizar workload.');
      }
      const ns = assertValidK8sName(body.namespace, 'namespace');
      if (ns === 'kube-system') {
        throw new ValidationError('Workloads em kube-system são bloqueados para atualização automática.');
      }
      const name = assertValidK8sName(body.workloadName, 'workload');
      if (
        body.workloadKind !== 'deployment' &&
        body.workloadKind !== 'statefulset' &&
        body.workloadKind !== 'daemonset'
      ) {
        throw new ValidationError('Tipo de workload K8s inválido para rollout.');
      }

      await this.k8sWorkloads.restartWorkload(body.workloadKind, ns, name);
      this.clearCache();
      return {
        ok: true,
        message: `Rollout restart disparado para ${ns}/${body.workloadKind}/${name}. O K3s recriará os pods com a nova imagem.`,
      };
    }

    // Docker: valida container e imagem e faz pull do novo digest
    assertValidDockerId(body.workloadName, 'container');
    const safeImage = assertValidDockerImageTarget(body.image);
    await this.dockerService.pullImage(safeImage);
    this.clearCache();
    return {
      ok: true,
      message: `Imagem "${safeImage}" atualizada localmente via docker pull. Recrie o container ou re-aplique o Compose para ativar o novo digest.`,
    };
  }
}
