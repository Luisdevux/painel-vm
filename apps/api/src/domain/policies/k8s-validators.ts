import { ForbiddenError, ValidationError } from '../errors/app-error.js';

const RFC1123_LABEL_RE = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const RFC1123_SUBDOMAIN_RE = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;
const OCI_IMAGE_RE =
  /^(?:[a-zA-Z0-9][a-zA-Z0-9._-]*(?::[0-9]{1,5})?\/)?[a-zA-Z0-9][a-zA-Z0-9._/-]{0,200}(?::[a-zA-Z0-9._-]{1,128})?(?:@sha256:[a-f0-9]{64})?$/;
const CONFIG_KEY_RE = /^[-._a-zA-Z0-9]{1,253}$/;
const IMAGE_ID_RE = /^(sha256:)?[a-f0-9]{12,64}$/i;

export const PROTECTED_SYSTEM_NAMESPACES = new Set([
  'default',
  'kube-system',
  'kube-public',
  'kube-node-lease',
]);

export const ALLOWED_YAML_APPLY_KINDS = new Set([
  'Namespace',
  'Deployment',
  'StatefulSet',
  'DaemonSet',
  'CronJob',
  'Job',
  'Pod',
  'Service',
  'Ingress',
  'ConfigMap',
  'Secret',
  'PersistentVolumeClaim',
  'HorizontalPodAutoscaler',
  'NetworkPolicy',
]);

export const ALLOWED_EXEC_SHELLS = new Set(['sh', 'bash', 'ash']);

export function assertValidK8sName(value: string, label = 'recurso'): string {
  const trimmed = value.trim();
  if (!RFC1123_LABEL_RE.test(trimmed)) {
    throw new ValidationError(
      `Nome de ${label} inválido ("${value}"). Deve seguir RFC-1123 (letras minúsculas, números e hífen).`,
    );
  }
  return trimmed;
}

export function assertValidK8sSubdomain(value: string, label = 'host'): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.length > 253 || !RFC1123_SUBDOMAIN_RE.test(trimmed)) {
    throw new ValidationError(`Valor de ${label} inválido: ${value}`);
  }
  return trimmed;
}

export function assertNotProtectedNamespace(ns: string): string {
  const valid = assertValidK8sName(ns, 'namespace');
  if (PROTECTED_SYSTEM_NAMESPACES.has(valid)) {
    throw new ForbiddenError(`O namespace de sistema "${valid}" é protegido contra exclusão.`);
  }
  return valid;
}

export function assertValidOciImage(image: string): string {
  const trimmed = image.trim();
  if (!OCI_IMAGE_RE.test(trimmed) || /\s/.test(trimmed)) {
    throw new ValidationError(`Referência de imagem OCI inválida: ${image}`);
  }
  return trimmed;
}

export function assertValidConfigKey(key: string): string {
  if (!CONFIG_KEY_RE.test(key)) {
    throw new ValidationError(`Chave inválida em ConfigMap/Secret: ${key}`);
  }
  return key;
}

export function assertSafeExecShell(shell: string | undefined): string {
  const chosen = (shell ?? 'sh').trim();
  if (!ALLOWED_EXEC_SHELLS.has(chosen)) {
    throw new ValidationError(`Shell não permitido para exec: ${chosen}. Use sh, bash ou ash.`);
  }
  return chosen;
}

export function assertSafeYamlKind(kind: string): string {
  if (!ALLOWED_YAML_APPLY_KINDS.has(kind)) {
    throw new ForbiddenError(
      `Kind "${kind}" bloqueado pela política de segurança do Editor YAML (RBAC/ClusterRole não são aplicáveis por aqui).`,
    );
  }
  return kind;
}

export function assertValidImageId(id: string): string {
  const trimmed = id.trim();
  if (!IMAGE_ID_RE.test(trimmed)) {
    throw new ValidationError(`ID de imagem containerd inválido: ${id}`);
  }
  return trimmed;
}
