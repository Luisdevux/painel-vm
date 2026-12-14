import { describe, expect, it } from 'vitest';
import {
  normalizeSha256Digest,
  parseImageReference,
  parseWwwAuthenticateBearer,
} from './oci-registry.client.js';

describe('oci-registry.client — parse de imagens OCI e desafios Bearer', () => {
  it('normaliza imagens curtas do Docker Hub, GHCR, GitLab, digest fixo e registries locais', () => {
    expect(parseImageReference('nginx:1.27-alpine')).toMatchObject({
      registry: 'registry-1.docker.io',
      repository: 'library/nginx',
      tag: '1.27-alpine',
      pinnedDigest: null,
      isLocalOnly: false,
    });

    expect(parseImageReference('itzg/minecraft-server')).toMatchObject({
      registry: 'registry-1.docker.io',
      repository: 'itzg/minecraft-server',
      tag: 'latest',
      isLocalOnly: false,
    });

    expect(parseImageReference('ghcr.io/luisdevux/rotardv-api:prod')).toMatchObject({
      registry: 'ghcr.io',
      repository: 'luisdevux/rotardv-api',
      tag: 'prod',
      isLocalOnly: false,
    });

    expect(parseImageReference('localhost:5000/meu-app:dev')).toMatchObject({
      registry: 'localhost:5000',
      repository: 'meu-app',
      tag: 'dev',
      isLocalOnly: true,
    });

    const digest = `sha256:${'a'.repeat(64)}`;
    expect(parseImageReference(`redis:7@${digest}`)).toMatchObject({
      registry: 'registry-1.docker.io',
      repository: 'library/redis',
      tag: '7',
      pinnedDigest: digest,
    });
  });

  it('extrai parâmetros WWW-Authenticate Bearer e normaliza sha256 digests de imageID K8s', () => {
    const parsed = parseWwwAuthenticateBearer(
      'Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/nginx:pull"',
    );
    expect(parsed).toEqual({
      realm: 'https://auth.docker.io/token',
      service: 'registry.docker.io',
      scope: 'repository:library/nginx:pull',
    });
    expect(parseWwwAuthenticateBearer('Basic realm="private"')).toBeNull();

    const hex = 'b'.repeat(64);
    expect(normalizeSha256Digest(`docker-pullable://ghcr.io/org/app@sha256:${hex}`)).toBe(
      `sha256:${hex}`,
    );
    expect(normalizeSha256Digest('invalid-digest')).toBeNull();
  });
});
