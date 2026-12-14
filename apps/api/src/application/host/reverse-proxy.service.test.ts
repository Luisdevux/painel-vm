import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../../domain/errors/app-error.js';
import {
  assertSafeProxyFilePath,
  parseCaddyfileSites,
  parseNginxServerBlocks,
} from './reverse-proxy.service.js';

describe('ReverseProxyService — parsers Caddy/Nginx e isolamento de caminhos', () => {
  it('faz parse de Caddyfile extraindo domínios, reverse_proxy e TLS automático', () => {
    const caddyfile = `
      {
        email ops@example.com
      }

      (common_headers) {
        header X-Frame-Options DENY
      }

      api.example.com, www.example.com {
        import common_headers
        reverse_proxy 127.0.0.1:3000 # upstream local
      }

      http://internal.example.com {
        reverse_proxy localhost:8080
      }
    `;

    const sites = parseCaddyfileSites(caddyfile);
    expect(sites).toHaveLength(2);
    expect(sites[0]).toMatchObject({
      domains: ['api.example.com', 'www.example.com'],
      upstreams: ['127.0.0.1:3000'],
      tlsEnabled: true,
    });
    expect(sites[1]).toMatchObject({
      domains: ['internal.example.com'],
      upstreams: ['localhost:8080'],
      tlsEnabled: false,
    });
  });

  it('faz parse de blocos server Nginx com server_name, proxy_pass e ssl_certificate', () => {
    const nginxConf = `
      server {
        listen 443 ssl http2;
        server_name app.example.com api.example.com;
        ssl_certificate /etc/letsencrypt/live/app.example.com/fullchain.pem;
        location / {
          proxy_pass http://127.0.0.1:4000;
        }
      }
      server {
        listen 80;
        server_name legacy.example.com;
        location / {
          proxy_pass http://127.0.0.1:9000;
        }
      }
    `;

    const blocks = parseNginxServerBlocks(nginxConf);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      domains: ['app.example.com', 'api.example.com'],
      upstreams: ['http://127.0.0.1:4000'],
      tlsEnabled: true,
      certPath: '/etc/letsencrypt/live/app.example.com/fullchain.pem',
    });
    expect(blocks[1]).toMatchObject({
      domains: ['legacy.example.com'],
      upstreams: ['http://127.0.0.1:9000'],
      tlsEnabled: false,
    });
  });

  it('permite apenas arquivos oficiais de Caddy/Nginx e bloqueia path traversal', () => {
    expect(
      assertSafeProxyFilePath('caddy', '/etc/caddy/Caddyfile', { checkFilesystem: false }),
    ).toBe('/etc/caddy/Caddyfile');
    expect(
      assertSafeProxyFilePath('caddy', '/etc/caddy/conf.d/app.caddy', { checkFilesystem: false }),
    ).toBe('/etc/caddy/conf.d/app.caddy');
    expect(
      assertSafeProxyFilePath('nginx', '/etc/nginx/sites-available/api.conf', {
        checkFilesystem: false,
      }),
    ).toBe('/etc/nginx/sites-available/api.conf');

    expect(() =>
      assertSafeProxyFilePath('caddy', '/etc/caddy/../shadow', { checkFilesystem: false }),
    ).toThrow(ForbiddenError);
    expect(() =>
      assertSafeProxyFilePath('nginx', '/etc/passwd', { checkFilesystem: false }),
    ).toThrow(ForbiddenError);
    expect(() =>
      assertSafeProxyFilePath('nginx', '/etc/nginx/sites-available/foo.bak', {
        checkFilesystem: false,
      }),
    ).toThrow(ForbiddenError);
  });
});
