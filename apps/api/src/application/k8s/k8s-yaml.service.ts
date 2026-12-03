import { PatchStrategy, type KubernetesObject } from '@kubernetes/client-node';
import { CORE_SCHEMA, dump as dumpYaml, loadAll as loadAllYaml } from 'js-yaml';
import type { ApplyYamlResult, K8sYamlDiffResponse, K8sYamlQuery } from '@vmcontrol/shared';
import { ValidationError } from '../../domain/errors/app-error.js';
import { assertSafeYamlKind, assertValidK8sName } from '../../domain/policies/k8s-validators.js';
import { normalizeK8sError, type K8sClientProvider } from '../../infrastructure/k8s/k8s-client.js';

const KIND_TO_API_VERSION: Record<K8sYamlQuery['kind'], string> = {
  Deployment: 'apps/v1',
  StatefulSet: 'apps/v1',
  DaemonSet: 'apps/v1',
  CronJob: 'batch/v1',
  Service: 'v1',
  Ingress: 'networking.k8s.io/v1',
  ConfigMap: 'v1',
  PersistentVolumeClaim: 'v1',
};

export interface ValidatedManifest extends KubernetesObject {
  apiVersion: string;
  kind: string;
  metadata: {
    name: string;
    namespace?: string;
    [key: string]: unknown;
  };
}

/**
 * Parse seguro de YAML multi-documento usando CORE_SCHEMA (bloqueia tags JS/funções arbitrárias — OWASP A03/A08,
 * enquanto trata corretamente escalares vazios como `emptyDir:` e separadores `---` finais como null).
 */
export function parseAndValidateYamlManifests(yamlText: string): ValidatedManifest[] {
  let rawDocs: unknown[];
  try {
    rawDocs = loadAllYaml(yamlText, null, { schema: CORE_SCHEMA });
  } catch (err) {
    throw new ValidationError(
      `YAML sintaticamente inválido: ${err instanceof Error ? err.message : 'erro de parse'}`,
    );
  }

  const docs = rawDocs.filter((d) => d !== null && d !== undefined);
  if (docs.length === 0) {
    throw new ValidationError('Nenhum manifesto Kubernetes encontrado no YAML informado.');
  }
  if (docs.length > 20) {
    throw new ValidationError('Limite máximo de 20 documentos por aplicação YAML.');
  }

  return docs.map((doc, idx) => {
    if (typeof doc !== 'object' || Array.isArray(doc)) {
      throw new ValidationError(`Documento #${idx + 1} não é um objeto YAML válido.`);
    }
    const obj = doc as Record<string, unknown>;
    const apiVersion = typeof obj.apiVersion === 'string' ? obj.apiVersion.trim() : '';
    const kind = typeof obj.kind === 'string' ? obj.kind.trim() : '';
    const metadata = obj.metadata as Record<string, unknown> | undefined;
    const name = typeof metadata?.name === 'string' ? metadata.name.trim() : '';
    const namespace = typeof metadata?.namespace === 'string' ? metadata.namespace.trim() : undefined;

    if (!apiVersion || !kind || !name) {
      throw new ValidationError(
        `Documento #${idx + 1} precisa definir apiVersion, kind e metadata.name.`,
      );
    }

    assertSafeYamlKind(kind);
    assertValidK8sName(name, `${kind}.metadata.name`);
    if (namespace) {
      assertValidK8sName(namespace, `${kind}.metadata.namespace`);
    }

    return obj as unknown as ValidatedManifest;
  });
}

/**
 * Workaround para @kubernetes/client-node v2: V1NetworkPolicyIngressRule renomeia a chave
 * OpenAPI `from` para `_from` no ObjectSerializer, descartando silenciosamente `ingress[].from`.
 */
function prepareSpecForClientNode(spec: ValidatedManifest): ValidatedManifest {
  if (spec.kind !== 'NetworkPolicy') return spec;
  const copy = structuredClone(spec) as unknown as Record<string, unknown>;
  const netSpec = copy.spec as { ingress?: Array<Record<string, unknown>> } | undefined;
  if (Array.isArray(netSpec?.ingress)) {
    for (const rule of netSpec.ingress) {
      if (rule && typeof rule === 'object' && 'from' in rule && !('_from' in rule)) {
        rule._from = rule.from;
      }
    }
  }
  return copy as unknown as ValidatedManifest;
}

function redactSecretFields(obj: Record<string, unknown>): void {
  for (const field of ['data', 'stringData'] as const) {
    const map = obj[field];
    if (map && typeof map === 'object' && !Array.isArray(map)) {
      const redacted: Record<string, string> = {};
      for (const key of Object.keys(map as Record<string, unknown>)) {
        redacted[key] = '***REDACTED***';
      }
      obj[field] = redacted;
    }
  }
}

function isK8sNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const rec = err as { code?: unknown; statusCode?: unknown; body?: unknown; response?: { statusCode?: unknown } };
  if (rec.code === 404 || rec.statusCode === 404 || rec.response?.statusCode === 404) return true;
  if (typeof rec.body === 'string' && rec.body.includes('"code":404')) return true;
  if (err instanceof Error && /\b404\b|not\s+found/i.test(err.message)) return true;
  return false;
}

export class K8sYamlService {
  constructor(private readonly provider: K8sClientProvider) {}

  async getResourceYaml(query: K8sYamlQuery): Promise<string> {
    const ns = assertValidK8sName(query.namespace, 'namespace');
    const name = assertValidK8sName(query.name, query.kind);
    const apiVersion = KIND_TO_API_VERSION[query.kind];
    const { objects } = this.provider.requireClients();

    try {
      const resource = await objects.read({
        apiVersion,
        kind: query.kind,
        metadata: { name, namespace: ns },
      });

      // Limpa campos internos ruidosos para edição limpa
      const clean = structuredClone(resource) as Record<string, unknown>;
      delete clean.status;
      const meta = clean.metadata as Record<string, unknown> | undefined;
      if (meta) {
        delete meta.managedFields;
        delete meta.resourceVersion;
        delete meta.uid;
        delete meta.generation;
        delete meta.creationTimestamp;
      }

      return dumpYaml(clean, { noRefs: true, lineWidth: 120 });
    } catch (err) {
      throw normalizeK8sError(err, `Falha ao ler YAML de ${query.kind}/${name}`);
    }
  }

  async applyYaml(yamlText: string, dryRun: boolean): Promise<ApplyYamlResult> {
    const manifests = parseAndValidateYamlManifests(yamlText);
    const { objects } = this.provider.requireClients();
    const dryRunFlag = dryRun ? 'All' : undefined;
    const applied: ApplyYamlResult['applied'] = [];

    for (const rawSpec of manifests) {
      const spec = prepareSpecForClientNode(rawSpec);
      const ns = spec.kind === 'Namespace' ? null : (spec.metadata.namespace ?? 'default');
      try {
        let exists = false;
        try {
          await objects.read({
            apiVersion: spec.apiVersion,
            kind: spec.kind,
            metadata: {
              name: spec.metadata.name,
              ...(ns ? { namespace: ns } : {}),
            },
          });
          exists = true;
        } catch (readErr) {
          if (!isK8sNotFoundError(readErr)) {
            throw readErr;
          }
          exists = false;
        }

        if (exists) {
          await objects.patch(
            spec,
            undefined,
            dryRunFlag,
            'vmcontrol',
            true,
            PatchStrategy.ServerSideApply,
          );
          applied.push({
            apiVersion: spec.apiVersion,
            kind: spec.kind,
            namespace: ns,
            name: spec.metadata.name,
            action: dryRun ? 'validated' : 'updated',
          });
        } else {
          await objects.create(spec, undefined, dryRunFlag, 'vmcontrol');
          applied.push({
            apiVersion: spec.apiVersion,
            kind: spec.kind,
            namespace: ns,
            name: spec.metadata.name,
            action: dryRun ? 'validated' : 'created',
          });
        }
      } catch (err) {
        throw normalizeK8sError(err, `Falha ao aplicar ${spec.kind}/${spec.metadata.name}`);
      }
    }

    return { dryRun, applied };
  }

  async diffYaml(yamlText: string): Promise<K8sYamlDiffResponse> {
    const manifests = parseAndValidateYamlManifests(yamlText);
    const { objects } = this.provider.requireClients();
    const items: K8sYamlDiffResponse['items'] = [];

    for (const spec of manifests) {
      const ns = spec.kind === 'Namespace' ? null : (spec.metadata.namespace ?? 'default');
      let exists = false;
      let currentYaml = '';

      try {
        const live = await objects.read({
          apiVersion: spec.apiVersion,
          kind: spec.kind,
          metadata: {
            name: spec.metadata.name,
            ...(ns ? { namespace: ns } : {}),
          },
        });
        const clean = structuredClone(live) as Record<string, unknown>;
        delete clean.status;
        const meta = clean.metadata as Record<string, unknown> | undefined;
        if (meta) {
          delete meta.managedFields;
          delete meta.resourceVersion;
          delete meta.uid;
          delete meta.generation;
          delete meta.creationTimestamp;
        }
        if (spec.kind === 'Secret') {
          redactSecretFields(clean);
        }
        exists = true;
        currentYaml = dumpYaml(clean, { noRefs: true, lineWidth: 120 });
      } catch (readErr) {
        if (!isK8sNotFoundError(readErr)) {
          throw normalizeK8sError(readErr, `Falha ao ler estado atual de ${spec.kind}/${spec.metadata.name}`);
        }
        exists = false;
        currentYaml = '';
      }

      const proposedObj = structuredClone(spec) as unknown as Record<string, unknown>;
      if (spec.kind === 'Secret') {
        redactSecretFields(proposedObj);
      }

      items.push({
        apiVersion: spec.apiVersion,
        kind: spec.kind,
        namespace: ns,
        name: spec.metadata.name,
        exists,
        currentYaml,
        proposedYaml: dumpYaml(proposedObj, { noRefs: true, lineWidth: 120 }),
      });
    }

    return { items };
  }
}
