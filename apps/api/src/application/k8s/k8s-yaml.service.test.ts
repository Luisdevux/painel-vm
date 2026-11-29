import { describe, expect, it } from 'vitest';
import { ForbiddenError, ValidationError } from '../../domain/errors/app-error.js';
import { parseAndValidateYamlManifests } from './k8s-yaml.service.js';

describe('K8sYamlService OWASP validation', () => {
  it('faz parse seguro de YAML multi-documento válido', () => {
    const manifest = `
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-config
  namespace: my-app
  creationTimestamp:
data:
  MODE: production
---
apiVersion: v1
kind: Service
metadata:
  name: app-service
  namespace: my-app
spec:
  ports:
    - port: 80
---
`;
    const docs = parseAndValidateYamlManifests(manifest);
    expect(docs).toHaveLength(2);
    expect(docs[0]!.kind).toBe('ConfigMap');
    expect(docs[1]!.kind).toBe('Service');
  });

  it('bloqueia escalação de privilégio via ClusterRoleBinding no YAML', () => {
    const evil = `
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: pwn-admin
`;
    expect(() => parseAndValidateYamlManifests(evil)).toThrow(ForbiddenError);
  });

  it('bloqueia tags YAML perigosas sob JSON_SCHEMA e nomes fora do padrão RFC-1123', () => {
    const badTag = `
apiVersion: v1
kind: ConfigMap
metadata:
  name: !!js/function 'function(){return 1}'
`;
    expect(() => parseAndValidateYamlManifests(badTag)).toThrow(ValidationError);

    const badName = `
apiVersion: v1
kind: ConfigMap
metadata:
  name: INVALID_NAME
`;
    expect(() => parseAndValidateYamlManifests(badName)).toThrow(ValidationError);
  });
});
