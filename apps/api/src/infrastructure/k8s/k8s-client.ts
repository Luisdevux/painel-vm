import fs from 'node:fs';
import {
  AppsV1Api,
  BatchV1Api,
  CoreV1Api,
  Exec,
  KubeConfig,
  KubernetesObjectApi,
  Log,
  Metrics,
  NetworkingV1Api,
  StorageV1Api,
} from '@kubernetes/client-node';
import {
  AppError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../domain/errors/app-error.js';

export interface K8sClients {
  kubeConfig: KubeConfig;
  core: CoreV1Api;
  apps: AppsV1Api;
  batch: BatchV1Api;
  networking: NetworkingV1Api;
  storage: StorageV1Api;
  objects: KubernetesObjectApi;
  metrics: Metrics;
  exec: Exec;
  log: Log;
}

export class K8sClientProvider {
  private clients: K8sClients | null = null;
  private initError: string | null = null;
  private resolvedPath: string | null = null;

  constructor(private readonly kubeconfigPath: string) {
    this.initialize();
  }

  private canReadFile(filePath: string): boolean {
    try {
      fs.accessSync(filePath, fs.constants.R_OK);
      return true;
    } catch {
      return false;
    }
  }

  private initialize(): void {
    const kc = new KubeConfig();
    try {
      const k3sFallback = '/etc/rancher/k3s/k3s.yaml';
      if (this.kubeconfigPath && this.canReadFile(this.kubeconfigPath)) {
        kc.loadFromFile(this.kubeconfigPath);
        this.resolvedPath = this.kubeconfigPath;
      } else if (this.kubeconfigPath !== k3sFallback && this.canReadFile(k3sFallback)) {
        kc.loadFromFile(k3sFallback);
        this.resolvedPath = k3sFallback;
      } else if (process.env.KUBERNETES_SERVICE_HOST) {
        kc.loadFromCluster();
        this.resolvedPath = 'in-cluster';
      } else {
        this.resolvedPath = null;
        this.initError = `Kubeconfig não encontrado em ${this.kubeconfigPath}`;
        return;
      }

      this.clients = {
        kubeConfig: kc,
        core: kc.makeApiClient(CoreV1Api),
        apps: kc.makeApiClient(AppsV1Api),
        batch: kc.makeApiClient(BatchV1Api),
        networking: kc.makeApiClient(NetworkingV1Api),
        storage: kc.makeApiClient(StorageV1Api),
        objects: KubernetesObjectApi.makeApiClient(kc),
        metrics: new Metrics(kc),
        exec: new Exec(kc),
        log: new Log(kc),
      };
      this.initError = null;
    } catch (err) {
      this.clients = null;
      this.initError = err instanceof Error ? err.message : 'Falha ao carregar kubeconfig';
    }
  }

  isAvailable(): boolean {
    return this.clients !== null;
  }

  getResolvedKubeconfigPath(): string | null {
    return this.resolvedPath;
  }

  getInitError(): string | null {
    return this.initError;
  }

  requireClients(): K8sClients {
    if (!this.clients) {
      this.initialize();
    }
    if (!this.clients) {
      throw new AppError(
        503,
        'INTERNAL_ERROR',
        this.initError ?? 'Cluster Kubernetes (K3s) indisponível neste ambiente.',
      );
    }
    return this.clients;
  }
}

export function normalizeK8sError(err: unknown, fallbackMessage: string): AppError {
  if (err instanceof AppError) return err;

  const anyErr = err as { code?: number; statusCode?: number; body?: unknown; message?: string };
  const status = anyErr?.code ?? anyErr?.statusCode;
  let k8sMessage = anyErr?.message ?? fallbackMessage;

  if (typeof anyErr?.body === 'string') {
    try {
      const parsed = JSON.parse(anyErr.body) as { message?: string };
      if (parsed.message) k8sMessage = parsed.message;
    } catch {
      // corpo não-JSON
    }
  } else if (anyErr?.body && typeof anyErr.body === 'object' && 'message' in anyErr.body) {
    const msg = (anyErr.body as { message?: unknown }).message;
    if (typeof msg === 'string') k8sMessage = msg;
  }

  if (status === 404) return new NotFoundError(k8sMessage);
  if (status === 403) return new ForbiddenError(k8sMessage);
  if (status === 400 || status === 409 || status === 422) return new ValidationError(k8sMessage);

  return new AppError(502, 'INTERNAL_ERROR', `${fallbackMessage}: ${k8sMessage}`);
}
