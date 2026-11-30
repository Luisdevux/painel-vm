import { PatchStrategy, setHeaderOptions } from '@kubernetes/client-node';
import type {
  CreateIngressBody,
  K8sConfigMap,
  K8sCreateKeyValueResourceBody,
  K8sCreatePullSecretBody,
  K8sIngress,
  K8sPvc,
  K8sSecretRevealed,
  K8sSecretSummary,
  K8sService,
} from '@vmcontrol/shared';
import {
  assertValidConfigKey,
  assertValidImageId,
  assertValidK8sName,
  assertValidK8sSubdomain,
} from '../../domain/policies/k8s-validators.js';
import { normalizeK8sError, type K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';
import type { CommandRunner } from '../../infrastructure/os/command-runner.js';

const CRICTL_ENDPOINT = 'unix:///run/k3s/containerd/containerd.sock';

function toIso(date?: Date | string): string | null {
  if (!date) return null;
  return date instanceof Date ? date.toISOString() : String(date);
}

export class K8sConfigNetworkService {
  constructor(
    private readonly provider: K8sClientProvider,
    private readonly runner: CommandRunner,
  ) {}

  async listServices(namespace?: string): Promise<K8sService[]> {
    if (!this.provider.isAvailable()) return [];
    const { core } = this.provider.requireClients();
    const ns = namespace ? assertValidK8sName(namespace, 'namespace') : undefined;

    try {
      const res = ns
        ? await core.listNamespacedService({ namespace: ns })
        : await core.listServiceForAllNamespaces();

      return (res.items ?? []).map((s) => ({
        namespace: s.metadata?.namespace ?? 'default',
        name: s.metadata?.name ?? 'unknown',
        type: s.spec?.type ?? 'ClusterIP',
        clusterIp: s.spec?.clusterIP ?? null,
        ports: (s.spec?.ports ?? []).map((p) => ({
          name: p.name ?? null,
          protocol: p.protocol ?? 'TCP',
          port: p.port,
          targetPort: String(p.targetPort ?? p.port),
          nodePort: p.nodePort ?? null,
        })),
        selector: s.spec?.selector ?? {},
        createdAt: toIso(s.metadata?.creationTimestamp),
      }));
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao listar services');
    }
  }

  async listIngresses(namespace?: string): Promise<K8sIngress[]> {
    if (!this.provider.isAvailable()) return [];
    const { networking } = this.provider.requireClients();
    const ns = namespace ? assertValidK8sName(namespace, 'namespace') : undefined;

    try {
      const res = ns
        ? await networking.listNamespacedIngress({ namespace: ns })
        : await networking.listIngressForAllNamespaces();

      return (res.items ?? []).map((ing) => {
        const hosts: string[] = [];
        const paths: K8sIngress['paths'] = [];

        for (const rule of ing.spec?.rules ?? []) {
          const host = rule.host ?? '*';
          if (!hosts.includes(host)) hosts.push(host);
          for (const p of rule.http?.paths ?? []) {
            paths.push({
              host,
              path: p.path ?? '/',
              pathType: p.pathType ?? 'Prefix',
              serviceName: p.backend?.service?.name ?? 'unknown',
              servicePort: String(
                p.backend?.service?.port?.number ?? p.backend?.service?.port?.name ?? 80,
              ),
            });
          }
        }

        return {
          namespace: ing.metadata?.namespace ?? 'default',
          name: ing.metadata?.name ?? 'unknown',
          ingressClass:
            ing.spec?.ingressClassName ??
            ing.metadata?.annotations?.['kubernetes.io/ingress.class'] ??
            null,
          hosts,
          paths,
          createdAt: toIso(ing.metadata?.creationTimestamp),
        };
      });
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao listar ingresses');
    }
  }

  async createIngress(namespace: string, body: CreateIngressBody): Promise<K8sIngress> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const name = assertValidK8sName(body.name, 'ingress');
    const host = assertValidK8sSubdomain(body.host, 'host');
    const serviceName = assertValidK8sName(body.serviceName, 'service');
    const ingressClass = body.ingressClass ? assertValidK8sName(body.ingressClass, 'ingressClass') : 'traefik';
    const pathValue = body.path.startsWith('/') ? body.path : `/${body.path}`;
    const { networking } = this.provider.requireClients();

    try {
      const created = await networking.createNamespacedIngress({
        namespace: ns,
        body: {
          apiVersion: 'networking.k8s.io/v1',
          kind: 'Ingress',
          metadata: {
            name,
            namespace: ns,
            annotations: { 'kubernetes.io/ingress.class': ingressClass },
          },
          spec: {
            ingressClassName: ingressClass,
            rules: [
              {
                host,
                http: {
                  paths: [
                    {
                      path: pathValue,
                      pathType: 'Prefix',
                      backend: {
                        service: {
                          name: serviceName,
                          port: { number: body.servicePort },
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      });

      return {
        namespace: ns,
        name: created.metadata?.name ?? name,
        ingressClass,
        hosts: [host],
        paths: [
          {
            host,
            path: pathValue,
            pathType: 'Prefix',
            serviceName,
            servicePort: String(body.servicePort),
          },
        ],
        createdAt: toIso(created.metadata?.creationTimestamp),
      };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao criar ingress ${ns}/${name}`);
    }
  }

  async deleteIngress(namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'ingress');
    const { networking } = this.provider.requireClients();
    try {
      await networking.deleteNamespacedIngress({ namespace: ns, name: safeName });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir ingress ${ns}/${safeName}`);
    }
  }

  async listConfigMaps(namespace: string): Promise<K8sConfigMap[]> {
    if (!this.provider.isAvailable()) return [];
    const ns = assertValidK8sName(namespace, 'namespace');
    const { core } = this.provider.requireClients();

    try {
      const res = await core.listNamespacedConfigMap({ namespace: ns });
      return (res.items ?? [])
        .filter((cm) => cm.metadata?.name !== 'kube-root-ca.crt')
        .map((cm) => {
          const data = cm.data ?? {};
          return {
            namespace: ns,
            name: cm.metadata?.name ?? 'unknown',
            data,
            keysCount: Object.keys(data).length,
            createdAt: toIso(cm.metadata?.creationTimestamp),
          };
        });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao listar ConfigMaps em ${ns}`);
    }
  }

  async updateConfigMap(
    namespace: string,
    name: string,
    data: Record<string, string>,
    rolloutWorkloads: boolean,
  ): Promise<{ restartedWorkloads: string[] }> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'configmap');
    for (const key of Object.keys(data)) assertValidConfigKey(key);
    const { core } = this.provider.requireClients();

    try {
      const current = await core.readNamespacedConfigMap({ namespace: ns, name: safeName });
      current.data = data;
      await core.replaceNamespacedConfigMap({ namespace: ns, name: safeName, body: current });

      const restartedWorkloads = rolloutWorkloads
        ? await this.rolloutReferencingWorkloads(ns, safeName)
        : [];
      return { restartedWorkloads };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao atualizar ConfigMap ${ns}/${safeName}`);
    }
  }

  /**
   * OWASP A02: Nunca retorna valores em texto puro na listagem de Secrets.
   */
  async listSecretsMasked(namespace: string): Promise<K8sSecretSummary[]> {
    if (!this.provider.isAvailable()) return [];
    const ns = assertValidK8sName(namespace, 'namespace');
    const { core } = this.provider.requireClients();

    try {
      const res = await core.listNamespacedSecret({ namespace: ns });
      return (res.items ?? [])
        .filter(
          (sec) =>
            sec.type !== 'kubernetes.io/service-account-token' &&
            sec.type !== 'helm.sh/release.v1',
        )
        .map((sec) => {
          const keys = Object.entries(sec.data ?? {}).map(([key, b64]) => ({
            key,
            sizeBytes: Buffer.from(b64, 'base64').byteLength,
          }));
          return {
            namespace: ns,
            name: sec.metadata?.name ?? 'unknown',
            type: sec.type ?? 'Opaque',
            keys,
            createdAt: toIso(sec.metadata?.creationTimestamp),
          };
        });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao listar Secrets em ${ns}`);
    }
  }

  async revealSecret(namespace: string, name: string): Promise<K8sSecretRevealed> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'secret');
    const { core } = this.provider.requireClients();

    try {
      const sec = await core.readNamespacedSecret({ namespace: ns, name: safeName });
      const decoded: Record<string, string> = {};
      for (const [key, b64] of Object.entries(sec.data ?? {})) {
        decoded[key] = Buffer.from(b64, 'base64').toString('utf8');
      }
      return {
        namespace: ns,
        name: sec.metadata?.name ?? safeName,
        type: sec.type ?? 'Opaque',
        data: decoded,
      };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao revelar Secret ${ns}/${safeName}`);
    }
  }

  async updateSecret(
    namespace: string,
    name: string,
    plainData: Record<string, string>,
    rolloutWorkloads: boolean,
  ): Promise<{ restartedWorkloads: string[] }> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'secret');
    const encoded: Record<string, string> = {};
    for (const [key, val] of Object.entries(plainData)) {
      assertValidConfigKey(key);
      encoded[key] = Buffer.from(val, 'utf8').toString('base64');
    }
    const { core } = this.provider.requireClients();

    try {
      const current = await core.readNamespacedSecret({ namespace: ns, name: safeName });
      current.data = encoded;
      await core.replaceNamespacedSecret({ namespace: ns, name: safeName, body: current });

      const restartedWorkloads = rolloutWorkloads
        ? await this.rolloutReferencingWorkloads(ns, safeName)
        : [];
      return { restartedWorkloads };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao atualizar Secret ${ns}/${safeName}`);
    }
  }

  async listPvcs(namespace?: string): Promise<K8sPvc[]> {
    if (!this.provider.isAvailable()) return [];
    const { core } = this.provider.requireClients();
    const ns = namespace ? assertValidK8sName(namespace, 'namespace') : undefined;

    try {
      const res = ns
        ? await core.listNamespacedPersistentVolumeClaim({ namespace: ns })
        : await core.listPersistentVolumeClaimForAllNamespaces();

      return (res.items ?? []).map((pvc) => ({
        namespace: pvc.metadata?.namespace ?? 'default',
        name: pvc.metadata?.name ?? 'unknown',
        status: pvc.status?.phase ?? 'Unknown',
        capacity: pvc.status?.capacity?.storage ?? pvc.spec?.resources?.requests?.storage ?? null,
        storageClass: pvc.spec?.storageClassName ?? null,
        accessModes: pvc.spec?.accessModes ?? [],
        volumeName: pvc.spec?.volumeName ?? null,
        createdAt: toIso(pvc.metadata?.creationTimestamp),
      }));
    } catch (err) {
      throw normalizeK8sError(err, 'Falha ao listar PVCs');
    }
  }

  async deletePvc(namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'pvc');
    const { core } = this.provider.requireClients();
    try {
      await core.deleteNamespacedPersistentVolumeClaim({ namespace: ns, name: safeName });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir PVC ${ns}/${safeName}`);
    }
  }

  async deleteService(namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'service');
    const { core } = this.provider.requireClients();
    try {
      await core.deleteNamespacedService({ namespace: ns, name: safeName });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir Service ${ns}/${safeName}`);
    }
  }

  async createConfigMap(namespace: string, body: K8sCreateKeyValueResourceBody): Promise<K8sConfigMap> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(body.name, 'configmap');
    for (const key of Object.keys(body.data)) assertValidConfigKey(key);
    const { core } = this.provider.requireClients();
    try {
      const created = await core.createNamespacedConfigMap({
        namespace: ns,
        body: { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: safeName, namespace: ns }, data: body.data },
      });
      const data = created.data ?? body.data;
      return {
        namespace: ns,
        name: created.metadata?.name ?? safeName,
        data,
        keysCount: Object.keys(data).length,
        createdAt: toIso(created.metadata?.creationTimestamp),
      };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao criar ConfigMap ${ns}/${safeName}`);
    }
  }

  async deleteConfigMap(namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'configmap');
    const { core } = this.provider.requireClients();
    try {
      await core.deleteNamespacedConfigMap({ namespace: ns, name: safeName });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir ConfigMap ${ns}/${safeName}`);
    }
  }

  async createSecret(namespace: string, body: K8sCreateKeyValueResourceBody): Promise<K8sSecretSummary> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(body.name, 'secret');
    const encoded: Record<string, string> = {};
    for (const [k, v] of Object.entries(body.data)) {
      assertValidConfigKey(k);
      encoded[k] = Buffer.from(v, 'utf8').toString('base64');
    }
    const { core } = this.provider.requireClients();
    try {
      const created = await core.createNamespacedSecret({
        namespace: ns,
        body: {
          apiVersion: 'v1',
          kind: 'Secret',
          type: 'Opaque',
          metadata: { name: safeName, namespace: ns },
          data: encoded,
        },
      });
      return {
        namespace: ns,
        name: created.metadata?.name ?? safeName,
        type: created.type ?? 'Opaque',
        keys: Object.entries(body.data).map(([key, val]) => ({
          key,
          sizeBytes: Buffer.byteLength(val, 'utf8'),
        })),
        createdAt: toIso(created.metadata?.creationTimestamp),
      };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao criar Secret ${ns}/${safeName}`);
    }
  }

  async createImagePullSecret(
    namespace: string,
    body: K8sCreatePullSecretBody,
  ): Promise<K8sSecretSummary> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(body.name, 'secret');
    const authToken = Buffer.from(`${body.username}:${body.password}`, 'utf8').toString('base64');
    const dockerConfig = JSON.stringify({
      auths: {
        [body.server]: {
          username: body.username,
          password: body.password,
          ...(body.email ? { email: body.email } : {}),
          auth: authToken,
        },
      },
    });
    const b64Config = Buffer.from(dockerConfig, 'utf8').toString('base64');
    const { core } = this.provider.requireClients();
    try {
      const created = await core.createNamespacedSecret({
        namespace: ns,
        body: {
          apiVersion: 'v1',
          kind: 'Secret',
          type: 'kubernetes.io/dockerconfigjson',
          metadata: { name: safeName, namespace: ns },
          data: { '.dockerconfigjson': b64Config },
        },
      });
      return {
        namespace: ns,
        name: created.metadata?.name ?? safeName,
        type: 'kubernetes.io/dockerconfigjson',
        keys: [{ key: '.dockerconfigjson', sizeBytes: Buffer.byteLength(dockerConfig, 'utf8') }],
        createdAt: toIso(created.metadata?.creationTimestamp),
      };
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao criar imagePullSecret ${ns}/${safeName}`);
    }
  }

  async deleteSecret(namespace: string, name: string): Promise<void> {
    const ns = assertValidK8sName(namespace, 'namespace');
    const safeName = assertValidK8sName(name, 'secret');
    const { core } = this.provider.requireClients();
    try {
      await core.deleteNamespacedSecret({ namespace: ns, name: safeName });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao excluir Secret ${ns}/${safeName}`);
    }
  }

  async removeContainerImage(imageId: string): Promise<void> {
    const safeId = assertValidImageId(imageId);
    if (process.platform !== 'linux') return;
    await this.runner.run('crictl', ['--runtime-endpoint', CRICTL_ENDPOINT, 'rmi', safeId], {
      useSudo: true,
      timeoutMs: 30_000,
    });
  }

  private async rolloutReferencingWorkloads(ns: string, resourceName: string): Promise<string[]> {
    const { apps } = this.provider.requireClients();
    const opts = setHeaderOptions('Content-Type', PatchStrategy.StrategicMergePatch);
    const restarted: string[] = [];
    const patchBody = {
      spec: {
        template: {
          metadata: {
            annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() },
          },
        },
      },
    };

    try {
      const [deps, sts] = await Promise.all([
        apps.listNamespacedDeployment({ namespace: ns }),
        apps.listNamespacedStatefulSet({ namespace: ns }),
      ]);

      for (const d of deps.items ?? []) {
        const name = d.metadata?.name;
        if (name && JSON.stringify(d.spec?.template?.spec ?? {}).includes(`"${resourceName}"`)) {
          await apps.patchNamespacedDeployment({ namespace: ns, name, body: patchBody }, opts);
          restarted.push(`deployment/${name}`);
        }
      }

      for (const s of sts.items ?? []) {
        const name = s.metadata?.name;
        if (name && JSON.stringify(s.spec?.template?.spec ?? {}).includes(`"${resourceName}"`)) {
          await apps.patchNamespacedStatefulSet({ namespace: ns, name, body: patchBody }, opts);
          restarted.push(`statefulset/${name}`);
        }
      }
    } catch {
      // Rollout é best-effort após persistir ConfigMap/Secret
    }

    return restarted;
  }
}
