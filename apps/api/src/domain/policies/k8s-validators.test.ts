import { describe, expect, it } from 'vitest';
import { ForbiddenError, ValidationError } from '../errors/app-error.js';
import {
  assertNotProtectedNamespace,
  assertSafeExecShell,
  assertSafeYamlKind,
  assertValidConfigKey,
  assertValidImageId,
  assertValidK8sName,
  assertValidOciImage,
} from './k8s-validators.js';

describe('K8s OWASP security validators', () => {
  it('valida nomes RFC-1123 e rejeita caracteres de injeção', () => {
    expect(assertValidK8sName('rotardv-prod')).toBe('rotardv-prod');
    expect(() => assertValidK8sName('Invalid_Name')).toThrow(ValidationError);
    expect(() => assertValidK8sName('pod; rm -rf /')).toThrow(ValidationError);
    expect(() => assertValidK8sName('../kube-system')).toThrow(ValidationError);
  });

  it('protege namespaces de sistema contra exclusão', () => {
    expect(assertNotProtectedNamespace('meu-app-qa')).toBe('meu-app-qa');
    expect(() => assertNotProtectedNamespace('kube-system')).toThrow(ForbiddenError);
    expect(() => assertNotProtectedNamespace('default')).toThrow(ForbiddenError);
  });

  it('valida referências OCI, chaves de config, shell allowlist e image IDs', () => {
    expect(assertValidOciImage('docker.io/luisdev18/rotardv-api:e6096346')).toBe(
      'docker.io/luisdev18/rotardv-api:e6096346',
    );
    expect(assertValidOciImage('localhost:5000/org/app:v1.2.3')).toBe(
      'localhost:5000/org/app:v1.2.3',
    );
    expect(() => assertValidOciImage('nginx:latest; whoami')).toThrow(ValidationError);

    expect(assertValidConfigKey('DATABASE_URL')).toBe('DATABASE_URL');
    expect(() => assertValidConfigKey('BAD KEY!')).toThrow(ValidationError);

    expect(assertSafeExecShell('bash')).toBe('bash');
    expect(() => assertSafeExecShell('/bin/sh -c id')).toThrow(ValidationError);

    expect(assertValidImageId('abc123456789def0')).toBe('abc123456789def0');
    expect(() => assertValidImageId('--all')).toThrow(ValidationError);
  });

  it('bloqueia kinds perigosos de escalação RBAC no Editor YAML', () => {
    expect(assertSafeYamlKind('Deployment')).toBe('Deployment');
    expect(() => assertSafeYamlKind('ClusterRoleBinding')).toThrow(ForbiddenError);
    expect(() => assertSafeYamlKind('ClusterRole')).toThrow(ForbiddenError);
  });
});
