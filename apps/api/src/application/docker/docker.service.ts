import { spawn } from 'node:child_process';
import type {
  DockerContainer,
  DockerContainerAction,
  DockerContainerInspect,
  DockerCreateContainerBody,
  DockerCreateNetworkBody,
  DockerCreateVolumeBody,
  DockerImage,
  DockerNetwork,
  DockerOverview,
  DockerPruneResult,
  DockerPruneTarget,
  DockerRegistryLoginBody,
  DockerVolume,
} from '@vmcontrol/shared';
import { AppError, CommandFailedError, ValidationError } from '../../domain/errors/app-error.js';
import {
  assertNotSystemDockerNetwork,
  assertValidDockerId,
  assertValidDockerImageTarget,
  maskContainerEnv,
  SYSTEM_DOCKER_NETWORKS,
} from '../../domain/policies/docker-validators.js';
import type { DockerEngineClient } from '../../infrastructure/docker/docker-client.js';
import { buildSafeSubprocessEnv } from '../../infrastructure/os/command-runner.js';

interface RawDockerInfo {
  ServerVersion?: string;
  OperatingSystem?: string;
  Architecture?: string;
  KernelVersion?: string;
  NCPU?: number;
  MemTotal?: number;
  Containers?: number;
  ContainersRunning?: number;
  ContainersPaused?: number;
  ContainersStopped?: number;
  Images?: number;
}

interface RawDockerVersion {
  Version?: string;
  ApiVersion?: string;
}

interface RawContainer {
  Id: string;
  Names?: string[];
  Image?: string;
  State?: string;
  Status?: string;
  Created?: number;
  Ports?: Array<{ IP?: string; PrivatePort: number; PublicPort?: number; Type?: string }>;
  Labels?: Record<string, string>;
  NetworkSettings?: { Networks?: Record<string, unknown> };
}

interface RawStats {
  cpu_stats?: {
    cpu_usage?: { total_usage?: number };
    system_cpu_usage?: number;
    online_cpus?: number;
  };
  precpu_stats?: {
    cpu_usage?: { total_usage?: number };
    system_cpu_usage?: number;
  };
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: { cache?: number; inactive_file?: number };
  };
}

interface RawInspect {
  Id: string;
  Name?: string;
  Created?: string;
  RestartCount?: number;
  Config?: {
    Image?: string;
    Cmd?: string[] | null;
    Entrypoint?: string[] | null;
    Env?: string[] | null;
    Labels?: Record<string, string> | null;
  };
  State?: {
    Status?: string;
    Running?: boolean;
    Paused?: boolean;
    Restarting?: boolean;
    ExitCode?: number;
    StartedAt?: string;
  };
  HostConfig?: {
    RestartPolicy?: { Name?: string };
  };
  Mounts?: Array<{ Type?: string; Source?: string; Destination?: string; RW?: boolean }>;
  NetworkSettings?: {
    Networks?: Record<string, { IPAddress?: string; Gateway?: string }>;
  };
}

interface RawImage {
  Id: string;
  RepoTags?: string[] | null;
  Size?: number;
  Created?: number;
}

interface RawVolume {
  Name: string;
  Driver?: string;
  Mountpoint?: string;
  Scope?: string;
  CreatedAt?: string;
  Labels?: Record<string, string> | null;
}

interface RawNetwork {
  Id: string;
  Name: string;
  Driver?: string;
  Scope?: string;
  Internal?: boolean;
  IPAM?: { Config?: Array<{ Subnet?: string; Gateway?: string }> };
  Containers?: Record<string, unknown>;
}

interface CpuPrevSample {
  cpuTotal: number;
  sysTotal: number;
}

function calcCpuPercent(stats: RawStats, prev?: CpuPrevSample): number | null {
  const curCpu = stats.cpu_stats?.cpu_usage?.total_usage ?? 0;
  const curSys = stats.cpu_stats?.system_cpu_usage ?? 0;
  const prevCpu = prev?.cpuTotal ?? stats.precpu_stats?.cpu_usage?.total_usage ?? 0;
  const prevSys = prev?.sysTotal ?? stats.precpu_stats?.system_cpu_usage ?? 0;
  const cpus = stats.cpu_stats?.online_cpus ?? 1;
  // Quando one-shot=true retorna precpu_stats zerado na primeira amostra, evita reportar média vitalícia falsa
  if (prevSys <= 0) return null;
  const cpuDelta = curCpu - prevCpu;
  const sysDelta = curSys - prevSys;
  if (sysDelta <= 0 || cpuDelta < 0) return 0;
  return Number(((cpuDelta / sysDelta) * cpus * 100).toFixed(2));
}

function splitImagePullRef(image: string): { fromImage: string; tag?: string } {
  if (image.includes('@sha256:')) {
    return { fromImage: image };
  }
  const lastSlash = image.lastIndexOf('/');
  const lastColon = image.lastIndexOf(':');
  if (lastColon > lastSlash) {
    return {
      fromImage: image.slice(0, lastColon),
      tag: image.slice(lastColon + 1),
    };
  }
  return { fromImage: image, tag: 'latest' };
}

export class DockerService {
  private readonly prevCpuSamples = new Map<string, CpuPrevSample>();

  constructor(private readonly client: DockerEngineClient) {}

  getClient(): DockerEngineClient {
    return this.client;
  }

  async getOverview(stacksCount = 0): Promise<DockerOverview> {
    const empty: DockerOverview = {
      available: false,
      socketPath: this.client.getSocketPath(),
      error: null,
      serverVersion: null,
      apiVersion: null,
      os: null,
      arch: null,
      kernelVersion: null,
      cpus: 0,
      memoryTotalBytes: 0,
      summary: {
        containersTotal: 0,
        containersRunning: 0,
        containersPaused: 0,
        containersStopped: 0,
        imagesCount: 0,
        volumesCount: 0,
        networksCount: 0,
        stacksCount,
      },
    };

    if (!this.client.hasSocketFile()) {
      return {
        ...empty,
        error: `Socket Docker não encontrado em ${this.client.getSocketPath()}. O painel ativa automaticamente este módulo em qualquer VM com Docker Engine instalado.`,
      };
    }

    try {
      const [info, version, volumesRes, networksRes] = await Promise.all([
        this.client.requestJson<RawDockerInfo>({ path: '/info', timeoutMs: 5_000 }),
        this.client.requestJson<RawDockerVersion>({ path: '/version', timeoutMs: 5_000 }),
        this.client
          .requestJson<{ Volumes?: RawVolume[] | null }>({ path: '/volumes', timeoutMs: 5_000 })
          .catch(() => ({ Volumes: [] })),
        this.client
          .requestJson<RawNetwork[]>({ path: '/networks', timeoutMs: 5_000 })
          .catch(() => []),
      ]);

      return {
        available: true,
        socketPath: this.client.getSocketPath(),
        error: null,
        serverVersion: info.ServerVersion ?? version.Version ?? null,
        apiVersion: version.ApiVersion ?? null,
        os: info.OperatingSystem ?? null,
        arch: info.Architecture ?? null,
        kernelVersion: info.KernelVersion ?? null,
        cpus: info.NCPU ?? 0,
        memoryTotalBytes: info.MemTotal ?? 0,
        summary: {
          containersTotal: info.Containers ?? 0,
          containersRunning: info.ContainersRunning ?? 0,
          containersPaused: info.ContainersPaused ?? 0,
          containersStopped: info.ContainersStopped ?? 0,
          imagesCount: info.Images ?? 0,
          volumesCount: volumesRes.Volumes?.length ?? 0,
          networksCount: networksRes.length,
          stacksCount,
        },
      };
    } catch (err) {
      return {
        ...empty,
        error: err instanceof Error ? err.message : 'Docker Engine indisponível.',
      };
    }
  }

  async listContainers(includeStats = true): Promise<DockerContainer[]> {
    if (!this.client.hasSocketFile()) return [];
    let raw: RawContainer[];
    try {
      raw = await this.client.requestJson<RawContainer[]>({ path: '/containers/json?all=1' });
    } catch {
      return [];
    }

    const statsMap = new Map<
      string,
      { cpuPercent: number | null; memUsageBytes: number | null; memLimitBytes: number | null }
    >();

    if (includeStats) {
      const running = raw.filter((c) => c.State === 'running').slice(0, 25);
      const runningIds = new Set(running.map((c) => c.Id));
      for (const cachedId of this.prevCpuSamples.keys()) {
        if (!runningIds.has(cachedId)) this.prevCpuSamples.delete(cachedId);
      }

      await Promise.all(
        running.map(async (c) => {
          try {
            const st = await this.client.requestJson<RawStats>({
              path: `/containers/${encodeURIComponent(c.Id)}/stats?stream=false&one-shot=true`,
              timeoutMs: 3_000,
            });
            const prev = this.prevCpuSamples.get(c.Id);
            const curCpu = st.cpu_stats?.cpu_usage?.total_usage ?? 0;
            const curSys = st.cpu_stats?.system_cpu_usage ?? 0;
            const cpuPercent = calcCpuPercent(st, prev);
            if (curSys > 0) {
              this.prevCpuSamples.set(c.Id, { cpuTotal: curCpu, sysTotal: curSys });
            }

            const cache = st.memory_stats?.stats?.inactive_file ?? st.memory_stats?.stats?.cache ?? 0;
            const rawUsage = st.memory_stats?.usage ?? 0;
            statsMap.set(c.Id, {
              cpuPercent,
              memUsageBytes: Math.max(0, rawUsage - cache),
              memLimitBytes: st.memory_stats?.limit ?? null,
            });
          } catch {
            // stats indisponíveis para este container
          }
        }),
      );
    }

    return raw
      .map((c) => {
        const cleanName = (c.Names?.[0] ?? c.Id.slice(0, 12)).replace(/^\/+/, '');
        const st = statsMap.get(c.Id);
        return {
          id: c.Id,
          shortId: c.Id.slice(0, 12),
          name: cleanName,
          image: c.Image ?? 'unknown',
          state: c.State ?? 'unknown',
          status: c.Status ?? '',
          createdAt: new Date((c.Created ?? 0) * 1000).toISOString(),
          ports: (c.Ports ?? []).map((p) => ({
            ip: p.IP ?? null,
            privatePort: p.PrivatePort,
            publicPort: p.PublicPort ?? null,
            type: p.Type ?? 'tcp',
          })),
          networks: Object.keys(c.NetworkSettings?.Networks ?? {}),
          composeProject: c.Labels?.['com.docker.compose.project'] ?? null,
          composeService: c.Labels?.['com.docker.compose.service'] ?? null,
          cpuPercent: st?.cpuPercent ?? null,
          memUsageBytes: st?.memUsageBytes ?? null,
          memLimitBytes: st?.memLimitBytes ?? null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async inspectContainer(id: string): Promise<DockerContainerInspect> {
    const safeId = assertValidDockerId(id, 'container');
    const raw = await this.client.requestJson<RawInspect>({
      path: `/containers/${encodeURIComponent(safeId)}/json`,
    });

    const networks = Object.entries(raw.NetworkSettings?.Networks ?? {}).map(([name, info]) => ({
      name,
      ipAddress: info.IPAddress || null,
      gateway: info.Gateway || null,
    }));

    return {
      id: raw.Id,
      name: (raw.Name ?? safeId).replace(/^\/+/, ''),
      image: raw.Config?.Image ?? '',
      created: raw.Created ?? '',
      state: {
        status: raw.State?.Status ?? 'unknown',
        running: Boolean(raw.State?.Running),
        paused: Boolean(raw.State?.Paused),
        restarting: Boolean(raw.State?.Restarting),
        exitCode: raw.State?.ExitCode ?? 0,
        startedAt: raw.State?.StartedAt ?? null,
      },
      restartPolicy: raw.HostConfig?.RestartPolicy?.Name ?? null,
      restartCount: raw.RestartCount ?? 0,
      cmd: raw.Config?.Cmd ?? [],
      entrypoint: raw.Config?.Entrypoint ?? [],
      env: maskContainerEnv(raw.Config?.Env ?? []),
      mounts: (raw.Mounts ?? []).map((m) => ({
        type: m.Type ?? 'bind',
        source: m.Source ?? '',
        destination: m.Destination ?? '',
        rw: Boolean(m.RW),
      })),
      networks,
      labels: raw.Config?.Labels ?? {},
    };
  }

  async containerAction(id: string, action: DockerContainerAction): Promise<void> {
    const safeId = assertValidDockerId(id, 'container');
    await this.client.requestJson({
      method: 'POST',
      path: `/containers/${encodeURIComponent(safeId)}/${action}`,
      timeoutMs: 30_000,
    });
  }

  async removeContainer(id: string, force = false): Promise<void> {
    const safeId = assertValidDockerId(id, 'container');
    await this.client.requestJson({
      method: 'DELETE',
      path: `/containers/${encodeURIComponent(safeId)}?force=${force ? '1' : '0'}`,
      timeoutMs: 30_000,
    });
  }

  async createContainer(body: DockerCreateContainerBody): Promise<{ id: string; name: string }> {
    const safeName = assertValidDockerId(body.name, 'container');
    const safeImage = assertValidDockerImageTarget(body.image);

    const exposedPorts: Record<string, Record<string, never>> = {};
    const portBindings: Record<string, Array<{ HostPort: string }>> = {};
    for (const p of body.ports) {
      const key = `${p.containerPort}/${p.protocol}`;
      exposedPorts[key] = {};
      portBindings[key] = [{ HostPort: String(p.hostPort) }];
    }

    const binds = body.volumes.map((v) => `${v.source}:${v.target}`);
    const env = body.env.map((e) => `${e.key}=${e.value}`);

    // Garante imagem disponível se ainda não existir localmente
    const createPayload = {
      Image: safeImage,
      Env: env,
      ExposedPorts: exposedPorts,
      HostConfig: {
        PortBindings: portBindings,
        Binds: binds,
        RestartPolicy: {
          Name: body.restartPolicy,
          ...(body.restartPolicy === 'on-failure' ? { MaximumRetryCount: 5 } : {}),
        },
        ...(body.network?.trim() ? { NetworkMode: assertValidDockerId(body.network, 'rede') } : {}),
      },
    };

    let created: { Id: string };
    try {
      created = await this.client.requestJson<{ Id: string }>({
        method: 'POST',
        path: `/containers/create?name=${encodeURIComponent(safeName)}`,
        body: createPayload,
        timeoutMs: 30_000,
      });
    } catch (err) {
      // Apenas faz pull automático quando o erro for 404 (imagem ausente localmente)
      const isImageMissing =
        (err instanceof AppError && err.statusCode === 404) ||
        (err instanceof Error && /no such image|404/i.test(err.message));
      if (!isImageMissing) {
        throw err;
      }
      await this.pullImage(safeImage);
      created = await this.client.requestJson<{ Id: string }>({
        method: 'POST',
        path: `/containers/create?name=${encodeURIComponent(safeName)}`,
        body: createPayload,
        timeoutMs: 30_000,
      });
    }

    if (body.startNow) {
      await this.containerAction(created.Id, 'start');
    }

    return { id: created.Id, name: safeName };
  }

  async registryLogin(body: DockerRegistryLoginBody): Promise<{ ok: boolean; message: string }> {
    const server = body.server.trim();
    if (/[\r\n\0\s]/.test(server) || server.startsWith('-')) {
      throw new ValidationError('Endereço de registry inválido.');
    }
    // Autentica via Docker Engine API + persiste credencial via docker login --password-stdin
    await this.client.requestJson({
      method: 'POST',
      path: '/auth',
      body: {
        serveraddress: server,
        username: body.username,
        password: body.password,
      },
      timeoutMs: 15_000,
    });

    if (process.platform === 'linux') {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const child = spawn('docker', ['login', server, '-u', body.username, '--password-stdin'], {
          stdio: ['pipe', 'ignore', 'pipe'],
          env: buildSafeSubprocessEnv(),
        });
        let stderr = '';
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          child.kill('SIGTERM');
          reject(new CommandFailedError('Timeout ao executar docker login (20s).'));
        }, 20_000);
        timer.unref?.();

        child.stderr?.on('data', (c: Buffer) => {
          stderr += c.toString('utf8');
        });
        child.on('error', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(); // best-effort se CLI docker não existir
        });
        child.stdin?.on('error', () => undefined);
        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new CommandFailedError(stderr.trim() || `docker login falhou (exit ${code})`));
        });
        child.stdin?.end(`${body.password}\n`);
      });
    }

    return { ok: true, message: `Autenticado com sucesso em ${server} como ${body.username}.` };
  }

  async listImages(): Promise<DockerImage[]> {
    if (!this.client.hasSocketFile()) return [];
    let raw: RawImage[];
    try {
      raw = await this.client.requestJson<RawImage[]>({ path: '/images/json?all=0' });
    } catch {
      return [];
    }

    return raw
      .map((img) => {
        const tags = (img.RepoTags ?? []).filter((t) => t !== '<none>:<none>');
        return {
          id: img.Id,
          shortId: img.Id.replace(/^sha256:/, '').slice(0, 12),
          repoTags: tags.length > 0 ? tags : ['<none>:<none>'],
          sizeBytes: img.Size ?? 0,
          createdAt: new Date((img.Created ?? 0) * 1000).toISOString(),
          dangling: tags.length === 0,
        };
      })
      .sort((a, b) => b.sizeBytes - a.sizeBytes);
  }

  async pullImage(rawRef: string): Promise<{ image: string; ok: boolean }> {
    const image = assertValidDockerImageTarget(rawRef);
    const { fromImage, tag } = splitImagePullRef(image);
    const qs = tag
      ? `fromImage=${encodeURIComponent(fromImage)}&tag=${encodeURIComponent(tag)}`
      : `fromImage=${encodeURIComponent(fromImage)}`;
    await this.client.requestStreamText({
      method: 'POST',
      path: `/images/create?${qs}`,
      timeoutMs: 300_000,
    });
    return { image: tag ? `${fromImage}:${tag}` : image, ok: true };
  }

  async removeImage(id: string, force = false): Promise<void> {
    const safeId = assertValidDockerImageTarget(id);
    await this.client.requestJson({
      method: 'DELETE',
      path: `/images/${encodeURIComponent(safeId)}?force=${force ? '1' : '0'}`,
      timeoutMs: 30_000,
    });
  }

  async listVolumes(): Promise<DockerVolume[]> {
    if (!this.client.hasSocketFile()) return [];
    try {
      const res = await this.client.requestJson<{ Volumes?: RawVolume[] | null }>({ path: '/volumes' });
      return (res.Volumes ?? [])
        .map((v) => ({
          name: v.Name,
          driver: v.Driver ?? 'local',
          mountpoint: v.Mountpoint ?? '',
          scope: v.Scope ?? 'local',
          createdAt: v.CreatedAt ?? null,
          labels: v.Labels ?? {},
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }

  async createVolume(body: DockerCreateVolumeBody): Promise<DockerVolume> {
    const name = assertValidDockerId(body.name, 'volume');
    const created = await this.client.requestJson<RawVolume>({
      method: 'POST',
      path: '/volumes/create',
      body: { Name: name, Driver: body.driver },
    });
    return {
      name: created.Name,
      driver: created.Driver ?? body.driver,
      mountpoint: created.Mountpoint ?? '',
      scope: created.Scope ?? 'local',
      createdAt: created.CreatedAt ?? null,
      labels: created.Labels ?? {},
    };
  }

  async removeVolume(name: string): Promise<void> {
    const safeName = assertValidDockerId(name, 'volume');
    await this.client.requestJson({
      method: 'DELETE',
      path: `/volumes/${encodeURIComponent(safeName)}`,
    });
  }

  async listNetworks(): Promise<DockerNetwork[]> {
    if (!this.client.hasSocketFile()) return [];
    try {
      const raw = await this.client.requestJson<RawNetwork[]>({ path: '/networks' });
      return raw
        .map((n) => {
          const ipam = n.IPAM?.Config?.[0];
          return {
            id: n.Id,
            shortId: n.Id.slice(0, 12),
            name: n.Name,
            driver: n.Driver ?? 'bridge',
            scope: n.Scope ?? 'local',
            internal: Boolean(n.Internal),
            subnet: ipam?.Subnet ?? null,
            gateway: ipam?.Gateway ?? null,
            containersCount: Object.keys(n.Containers ?? {}).length,
            isSystem: SYSTEM_DOCKER_NETWORKS.has(n.Name.toLowerCase()),
          };
        })
        .sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }

  async createNetwork(body: DockerCreateNetworkBody): Promise<{ id: string; name: string }> {
    const name = assertValidDockerId(body.name, 'rede');
    const res = await this.client.requestJson<{ Id: string }>({
      method: 'POST',
      path: '/networks/create',
      body: {
        Name: name,
        Driver: body.driver,
        Internal: body.internal,
        CheckDuplicate: true,
      },
    });
    return { id: res.Id, name };
  }

  async removeNetwork(idOrName: string): Promise<void> {
    const safe = assertValidDockerId(idOrName, 'rede');
    const networks = await this.listNetworks();
    const found = networks.find((n) => n.id === safe || n.shortId === safe || n.name === safe);
    if (found) {
      assertNotSystemDockerNetwork(found.name);
    } else {
      assertNotSystemDockerNetwork(safe);
    }

    await this.client.requestJson({
      method: 'DELETE',
      path: `/networks/${encodeURIComponent(safe)}`,
    });
  }

  async prune(target: DockerPruneTarget): Promise<DockerPruneResult> {
    let reclaimedBytes = 0;
    const messages: string[] = [];

    const runContainers = async () => {
      const r = await this.client.requestJson<{ SpaceReclaimed?: number; ContainersDeleted?: string[] | null }>({
        method: 'POST',
        path: '/containers/prune',
      });
      reclaimedBytes += r.SpaceReclaimed ?? 0;
      messages.push(`Containers removidos: ${r.ContainersDeleted?.length ?? 0}`);
    };

    const runImages = async () => {
      const r = await this.client.requestJson<{ SpaceReclaimed?: number; ImagesDeleted?: unknown[] | null }>({
        method: 'POST',
        path: '/images/prune',
      });
      reclaimedBytes += r.SpaceReclaimed ?? 0;
      messages.push(`Imagens dangling removidas: ${r.ImagesDeleted?.length ?? 0}`);
    };

    const runVolumes = async () => {
      const r = await this.client.requestJson<{ SpaceReclaimed?: number; VolumesDeleted?: string[] | null }>({
        method: 'POST',
        path: '/volumes/prune',
      });
      reclaimedBytes += r.SpaceReclaimed ?? 0;
      messages.push(`Volumes órfãos removidos: ${r.VolumesDeleted?.length ?? 0}`);
    };

    const runNetworks = async () => {
      const r = await this.client.requestJson<{ NetworksDeleted?: string[] | null }>({
        method: 'POST',
        path: '/networks/prune',
      });
      messages.push(`Redes sem uso removidas: ${r.NetworksDeleted?.length ?? 0}`);
    };

    if (target === 'containers' || target === 'all') await runContainers();
    if (target === 'images' || target === 'all') await runImages();
    if (target === 'volumes' || target === 'all') await runVolumes();
    if (target === 'networks' || target === 'all') await runNetworks();

    return { ok: true, reclaimedBytes, messages };
  }
}
