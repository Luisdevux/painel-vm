import { describe, expect, it } from 'vitest';
import { extractHosts, isDataServiceImage, keyPointsToBackend } from './workload-hosts.js';

describe('workload-hosts', () => {
  it('identifica imagens de banco/cache/fila corretamente', () => {
    expect(isDataServiceImage('postgres:16-alpine')).toBe(true);
    expect(isDataServiceImage('docker.io/library/redis:7')).toBe(true);
    expect(isDataServiceImage('dxflrs/garage:v2.0.0')).toBe(true);
    expect(isDataServiceImage('node:22-alpine')).toBe(false);
  });

  it('extrai hosts de URLs com credenciais, host:port e envs sem vazar segredos', () => {
    const found = extractHosts('DATABASE_URL', 'postgresql://user:s3cr3t@loja-db:5432/appdb');
    expect(found).toContainEqual({ host: 'loja-db', port: 5432, needsPortMatch: false });
    expect(JSON.stringify(found)).not.toContain('s3cr3t');

    expect(extractHosts('REDIS_HOST', 'redis-svc')).toContainEqual({
      host: 'redis-svc',
      port: null,
      needsPortMatch: false,
    });
    expect(keyPointsToBackend('API_URL')).toBe(true);
    expect(keyPointsToBackend('CORS_ORIGIN')).toBe(false);
  });
});
