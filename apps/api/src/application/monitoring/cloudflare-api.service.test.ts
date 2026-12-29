import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.service.js';
import { CloudflareApiService } from './cloudflare-api.service.js';

function createMockVault(cfg: Record<string, string> | null) {
  return {
    getSecret: vi.fn().mockResolvedValue(cfg),
    setSecret: vi.fn().mockResolvedValue(undefined),
    deleteSecret: vi.fn().mockResolvedValue(undefined),
  } as unknown as EncryptedSettingsService;
}

function cfJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const BASE_CFG = {
  apiToken: 'cf-test-token-1234567890',
  accountId: 'acc-111',
  tunnelId: 'tun-222',
  zoneId: 'zone-333',
  zoneName: 'example.com',
};

describe('CloudflareApiService — Access (Account + Zone + Reusable Policies)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reconhece app Access do próprio painel quando /accounts retorna [] e /zones retorna o app', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/accounts/acc-111/access/apps?per_page=100')) {
        return cfJsonResponse(200, { success: true, result: [] });
      }
      if (url.endsWith('/zones/zone-333/access/apps?per_page=100')) {
        return cfJsonResponse(200, {
          success: true,
          result: [
            {
              id: 'app-panel-1',
              name: 'Painel VM Control',
              domain: 'panel.example.com',
              self_hosted_domains: ['panel.example.com'],
              aud: 'aud-panel-secret-tag',
              type: 'self_hosted',
              session_duration: '24h',
              policies: [
                {
                  id: 'pol-1',
                  name: 'Acesso Admin',
                  decision: 'allow',
                  reusable: true,
                  include: [{ email: { email: 'admin@example.com' } }],
                },
              ],
            },
          ],
        });
      }
      return cfJsonResponse(404, { success: false, errors: [{ code: 404, message: 'not found' }] });
    });
    vi.stubGlobal('fetch', fetchMock);

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const list = await svc.listAccessApps('aud-panel-secret-tag', 'https://panel.example.com');

    expect(list.configured).toBe(true);
    expect(list.permissionError).toBeNull();
    expect(list.apps).toHaveLength(1);
    expect(list.apps[0]).toMatchObject({
      id: 'app-panel-1',
      name: 'Painel VM Control',
      domain: 'panel.example.com',
      scope: 'zone',
      isCurrentPanel: true,
      hasReusablePolicy: true,
      allowedEmails: ['admin@example.com'],
    });

    const syncStatus = await svc.getPanelAccessSyncStatus(
      'aud-panel-secret-tag',
      'https://panel.example.com',
    );
    expect(syncStatus).toEqual({
      configured: true,
      panelAppFound: true,
      appName: 'Painel VM Control',
      policyName: 'Acesso Admin',
      scope: 'zone',
      reusablePolicy: true,
    });
  });

  it('deduplica apps retornados tanto em /accounts quanto em /zones, preferindo escopo account', async () => {
    const sharedApp = {
      id: 'app-shared',
      name: 'Grafana',
      domain: 'grafana.example.com',
      type: 'self_hosted',
      session_duration: '12h',
      policies: [
        {
          id: 'pol-g',
          decision: 'allow',
          include: [{ email: { email: 'ops@example.com' } }],
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => cfJsonResponse(200, { success: true, result: [sharedApp] })),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const list = await svc.listAccessApps(undefined, 'https://other.example.com');

    expect(list.apps).toHaveLength(1);
    expect(list.apps[0]?.scope).toBe('account');
    expect(list.apps[0]?.isCurrentPanel).toBe(false);
  });

  it('atualiza política reutilizável pelo endpoint /accounts/{accountId}/access/policies/{id} sem precedence', async () => {
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        calls.push({ url, method, body });

        if (method === 'GET' && url.includes('/accounts/acc-111/access/apps?per_page=100')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'app-1',
                name: 'Painel',
                domain: 'panel.example.com',
                aud: 'aud-1',
                type: 'self_hosted',
              },
            ],
          });
        }
        if (method === 'GET' && url.includes('/zones/zone-333/access/apps?per_page=100')) {
          return cfJsonResponse(200, { success: true, result: [] });
        }
        if (method === 'GET' && url.endsWith('/accounts/acc-111/access/apps/app-1/policies')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'pol-reusable',
                name: 'Acesso Admin',
                decision: 'allow',
                reusable: true,
                precedence: 1,
                include: [{ email: { email: 'owner@example.com' } }],
              },
            ],
          });
        }
        if (method === 'PUT' && url.endsWith('/accounts/acc-111/access/policies/pol-reusable')) {
          return cfJsonResponse(200, { success: true, result: { id: 'pol-reusable' } });
        }
        return cfJsonResponse(404, { success: false, errors: [{ code: 404, message: 'unexpected' }] });
      }),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const res = await svc.syncPanelAccessEmails({
      panelAud: 'aud-1',
      publicOrigin: 'https://panel.example.com',
      addEmail: 'dev@example.com',
    });

    expect(res.synced).toBe(true);
    const putCall = calls.find((c) => c.method === 'PUT');
    expect(putCall?.url).toContain('/accounts/acc-111/access/policies/pol-reusable');
    expect(putCall?.body).not.toHaveProperty('precedence');
    expect(putCall?.body?.include).toEqual([
      { email: { email: 'owner@example.com' } },
      { email: { email: 'dev@example.com' } },
    ]);
  });

  it('exibe orientação clara quando política reutilizável falha por falta de permissão Account Access Edit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (method === 'GET' && url.includes('/accounts/acc-111/access/apps?per_page=100')) {
          return cfJsonResponse(200, { success: true, result: [] });
        }
        if (method === 'GET' && url.includes('/zones/zone-333/access/apps?per_page=100')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'app-zone',
                name: 'Painel',
                domain: 'panel.example.com',
                aud: 'aud-zone',
                type: 'self_hosted',
                policies: [
                  {
                    id: 'pol-r',
                    name: 'Acesso Admin',
                    decision: 'allow',
                    reusable: true,
                    include: [{ email: { email: 'owner@example.com' } }],
                  },
                ],
              },
            ],
          });
        }
        if (method === 'GET' && url.endsWith('/zones/zone-333/access/apps/app-zone/policies')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'pol-r',
                name: 'Acesso Admin',
                decision: 'allow',
                reusable: true,
                include: [{ email: { email: 'owner@example.com' } }],
              },
            ],
          });
        }
        if (method === 'PUT') {
          return cfJsonResponse(403, {
            success: false,
            errors: [{ code: 1010, error: 'auth.forbidden' }],
          });
        }
        return cfJsonResponse(404, { success: false, errors: [{ code: 404, message: 'not found' }] });
      }),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const res = await svc.syncPanelAccessEmails({
      panelAud: 'aud-zone',
      publicOrigin: 'https://panel.example.com',
      addEmail: 'novo@example.com',
    });

    expect(res.synced).toBe(false);
    expect(res.message).toContain('Account → Access: Apps and Policies → Edit');
  });

  it('retorna permissionError apenas quando ambos os escopos (account e zone) falham com 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        cfJsonResponse(403, { success: false, errors: [{ code: 1010, error: 'auth.forbidden' }] }),
      ),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const list = await svc.listAccessApps();
    expect(list.configured).toBe(true);
    expect(list.apps).toEqual([]);
    expect(list.permissionError).toContain('Access: Apps and Policies');
  });

  it('ao editar apenas e-mails de app existente não faz PUT desnecessário no app e preserva regras não-email', async () => {
    const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        calls.push({ url, method, body });

        if (method === 'GET' && url.endsWith('/accounts/acc-111/access/apps/app-edit')) {
          return cfJsonResponse(403, {
            success: false,
            errors: [{ code: 1010, error: 'auth.forbidden' }],
          });
        }
        if (method === 'GET' && url.endsWith('/zones/zone-333/access/apps/app-edit')) {
          return cfJsonResponse(200, {
            success: true,
            result: {
              id: 'app-edit',
              name: 'App Interno',
              domain: 'app.example.com',
              type: 'self_hosted',
              session_duration: '24h',
            },
          });
        }
        if (method === 'GET' && url.endsWith('/zones/zone-333/access/apps/app-edit/policies')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'pol-local',
                name: 'Allow Local',
                decision: 'allow',
                reusable: false,
                precedence: 1,
                include: [
                  { service_token: { token_id: 'svc-1' } },
                  { email: { email: 'old@example.com' } },
                ],
              },
            ],
          });
        }
        if (
          method === 'PUT' &&
          url.endsWith('/zones/zone-333/access/apps/app-edit/policies/pol-local')
        ) {
          return cfJsonResponse(200, { success: true, result: { id: 'pol-local' } });
        }
        return cfJsonResponse(404, { success: false, errors: [{ code: 404, message: 'unexpected' }] });
      }),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const saved = await svc.createOrUpdateAccessApp(
      {
        name: 'App Interno',
        domain: 'app.example.com',
        sessionDuration: '24h',
        allowedEmails: ['new@example.com'],
        allowedEmailDomains: [],
      },
      'app-edit',
    );

    expect(saved.scope).toBe('zone');
    expect(calls.some((c) => c.method === 'PUT' && c.url.endsWith('/access/apps/app-edit'))).toBe(
      false,
    );
    const putPolicy = calls.find(
      (c) => c.method === 'PUT' && c.url.endsWith('/policies/pol-local'),
    );
    expect(putPolicy?.body?.include).toEqual([
      { service_token: { token_id: 'svc-1' } },
      { email: { email: 'new@example.com' } },
    ]);
  });

  it('exporta Blueprint v2 completo com todas as categorias, coverage e tolerância a 403', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/accounts/acc-111/cfd_tunnel/tun-222/configurations')) {
          return cfJsonResponse(200, {
            success: true,
            result: {
              config: {
                ingress: [
                  {
                    hostname: 'status.example.com',
                    service: 'http://vmcontrol:80',
                    originRequest: { noTLSVerify: true },
                  },
                  { hostname: 'example.com', service: 'http://traefik:80' },
                  { service: 'http_status:404' },
                ],
                'warp-routing': { enabled: true },
              },
            },
          });
        }
        if (url.includes('/zones/zone-333/dns_records')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'dns-1',
                type: 'CNAME',
                name: 'status.example.com',
                content: 'tun-222.cfargotunnel.com',
                proxied: true,
                ttl: 1,
                comment: 'Status Page',
              },
            ],
          });
        }
        if (url.endsWith('/zones/zone-333/settings')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              { id: 'ssl', value: 'strict', editable: true },
              { id: 'always_use_https', value: 'on', editable: true },
              { id: 'http3', value: 'on', editable: true },
              { id: 'brotli', value: 'on', editable: true },
              { id: 'min_tls_version', value: '1.2', editable: true },
              { id: 'websockets', value: 'on', editable: true },
              { id: 'development_mode', value: 'off', editable: true },
              { id: 'advanced_ddos', value: 'off', editable: false },
            ],
          });
        }
        if (url.endsWith('/zones/zone-333/rulesets')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              { id: 'rs-1', kind: 'zone', phase: 'http_request_firewall_custom', name: 'WAF' },
            ],
          });
        }
        if (url.endsWith('/zones/zone-333/rulesets/rs-1')) {
          return cfJsonResponse(200, {
            success: true,
            result: {
              phase: 'http_request_firewall_custom',
              name: 'WAF',
              rules: [
                {
                  id: 'rule-x',
                  description: 'Bloquear path admin',
                  expression: '(http.host eq "example.com")',
                  action: 'block',
                  enabled: true,
                },
              ],
            },
          });
        }
        if (url.endsWith('/zones/zone-333/pagerules')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'pr-1',
                targets: [{ target: 'url', constraint: { operator: 'matches', value: 'example.com/*' } }],
                actions: [{ id: 'always_use_https' }],
                priority: 1,
                status: 'active',
              },
            ],
          });
        }
        if (url.includes('/access/apps?per_page=100')) {
          return cfJsonResponse(200, {
            success: true,
            result: [
              {
                id: 'app-1',
                name: 'Painel Admin',
                domain: 'panel.example.com',
                aud: 'aud-segredo-123',
                type: 'self_hosted',
                session_duration: '24h',
                auto_redirect_to_identity: true,
                policies: [
                  {
                    id: 'pol-1',
                    name: 'Acesso Admin',
                    decision: 'allow',
                    precedence: 1,
                    include: [{ email: { email: 'dono@example.com' } }],
                  },
                ],
              },
            ],
          });
        }
        if (url.includes('/firewall/access_rules/rules') || url.includes('/bot_management')) {
          return cfJsonResponse(403, {
            success: false,
            errors: [{ code: 10000, message: 'Authentication error' }],
          });
        }
        return cfJsonResponse(404, { success: false, errors: [{ code: 404, message: 'not found' }] });
      }),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const res = await svc.exportBlueprint(
      { templatizeDomain: true, anonymizeEmails: true },
      'aud-segredo-123',
      'https://panel.example.com',
    );
    const serialized = JSON.stringify(res.blueprint);
    expect(res.blueprint.schemaVersion).toBe(2);
    expect(serialized).not.toContain('cf-test-token-1234567890');
    expect(serialized).not.toContain('acc-111');
    expect(serialized).not.toContain('tun-222');
    expect(serialized).not.toContain('zone-333');
    expect(serialized).not.toContain('aud-segredo-123');
    expect(serialized).not.toContain('dono@example.com');

    expect(res.blueprint.zoneSettingsRaw.map((s) => s.id)).toContain('websockets');
    expect(res.blueprint.zoneSettingsRaw.map((s) => s.id)).not.toContain('development_mode');
    expect(res.blueprint.zoneSettingsRaw.map((s) => s.id)).not.toContain('advanced_ddos');
    expect(res.blueprint.rulesets).toHaveLength(1);
    expect(res.blueprint.rulesets[0]?.rules[0]).toMatchObject({
      description: 'Bloquear path admin',
      expression: '(http.host eq "{{DOMAIN}}")',
    });
    expect(res.blueprint.pageRules).toHaveLength(1);
    expect(res.blueprint.accessApps[0]?.options).toEqual({ auto_redirect_to_identity: true });
    expect(res.blueprint.accessApps[0]?.policies?.[0]?.include).toEqual([
      { email: { email: '{{OWNER_EMAIL}}' } },
    ]);
    expect(res.blueprint.coverage.some((c) => c.key === 'bot_management' && c.status === 'permission_missing')).toBe(true);
    expect(res.blueprint.coverage.some((c) => c.key === 'rulesets' && c.status === 'ok' && c.count === 1)).toBe(true);
  });

  it('pré-visualiza e importa Blueprint resolvendo domínio, túnel e e-mail do destino', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body =
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ method, url, body });

        if (method === 'GET' && url.endsWith('/cfd_tunnel/tun-222/configurations')) {
          return cfJsonResponse(200, { success: true, result: { config: { ingress: [] } } });
        }
        if (method === 'PUT' && url.endsWith('/cfd_tunnel/tun-222/configurations')) {
          return cfJsonResponse(200, { success: true, result: body });
        }
        if (method === 'GET' && url.includes('/dns_records')) {
          return cfJsonResponse(200, { success: true, result: [] });
        }
        if (method === 'POST' && url.endsWith('/zones/zone-333/dns_records')) {
          return cfJsonResponse(200, {
            success: true,
            result: { id: 'new-dns-1', ...body },
          });
        }
        if (method === 'PATCH' && url.endsWith('/zones/zone-333/settings')) {
          return cfJsonResponse(200, { success: true, result: [] });
        }
        if (method === 'GET' && url.includes('/access/apps?per_page=100')) {
          return cfJsonResponse(200, { success: true, result: [] });
        }
        if (method === 'POST' && url.endsWith('/accounts/acc-111/access/apps')) {
          return cfJsonResponse(200, {
            success: true,
            result: { id: 'app-new-1', aud: 'aud-new-xyz', ...body },
          });
        }
        if (method === 'GET' && url.endsWith('/accounts/acc-111/access/apps/app-new-1/policies')) {
          return cfJsonResponse(200, { success: true, result: [] });
        }
        if (method === 'POST' && url.endsWith('/accounts/acc-111/access/apps/app-new-1/policies')) {
          return cfJsonResponse(200, { success: true, result: { id: 'pol-new-1' } });
        }
        if (method === 'GET' && url.endsWith('/accounts/acc-111/access/apps/app-new-1')) {
          return cfJsonResponse(200, {
            success: true,
            result: { id: 'app-new-1', aud: 'aud-new-xyz', name: 'Painel Admin' },
          });
        }
        return cfJsonResponse(404, { success: false, errors: [{ code: 404, message: 'not found' }] });
      }),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const blueprint = {
      schemaVersion: 1 as const,
      exportedAt: new Date().toISOString(),
      templatized: true,
      sourceDomainHint: null,
      tunnel: {
        routes: [{ hostname: 'status.{{DOMAIN}}', service: 'http://vmcontrol:80' }],
        catchAllService: 'http_status:404',
        warpRoutingEnabled: null,
        privateRoutes: [],
      },
      dnsRecords: [
        {
          type: 'CNAME',
          name: 'status.{{DOMAIN}}',
          content: '{{TUNNEL_TARGET}}',
          proxied: true,
          ttl: 1,
          isTunnelCname: true,
        },
      ],
      zoneSettings: { ssl: 'strict' as const, alwaysUseHttps: true },
      zoneSettingsRaw: [],
      accessApps: [
        {
          name: 'Painel Admin',
          domain: 'panel.{{DOMAIN}}',
          type: 'self_hosted',
          sessionDuration: '24h',
          isPanelApp: true,
          allowedEmails: ['{{OWNER_EMAIL}}'],
          allowedEmailDomains: [],
        },
      ],
      firewallRules: [],
      zoneLockdowns: [],
      uaRules: [],
      rulesets: [],
      pageRules: [],
      wafRules: [],
      coverage: [],
      warnings: [],
    };

    const preview = await svc.previewBlueprint({
      blueprint,
      targetDomain: 'amigo.org',
      ownerEmail: 'amigo@email.com',
    });
    expect(preview.resolvedDomain).toBe('amigo.org');
    expect(preview.tunnelRoutes[0]?.hostname).toBe('status.amigo.org');
    expect(preview.dnsRecords[0]?.content).toBe('tun-222.cfargotunnel.com');
    expect(preview.accessApps[0]?.allowedEmails).toEqual(['amigo@email.com']);

    const imported = await svc.importBlueprint({
      blueprint,
      targetDomain: 'amigo.org',
      ownerEmail: 'amigo@email.com',
      mode: 'merge',
      sections: ['tunnelRoutes', 'dnsRecords', 'zoneSettings', 'accessApps'],
    });
    expect(imported.ok).toBe(true);
    expect(imported.summary).toMatchObject({
      tunnelRoutesApplied: 1,
      dnsCreated: 1,
      zoneSettingsUpdated: 2,
      accessAppsApplied: 1,
    });
    expect(imported.createdAccessAuds).toEqual([
      {
        name: 'Painel Admin',
        domain: 'panel.amigo.org',
        aud: 'aud-new-xyz',
        isPanelApp: true,
      },
    ]);
  });

  it('aplica zoneSettingsRaw com fallback individual e importa rulesets e pageRules', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ method, url });

        if (method === 'PATCH' && url.endsWith('/zones/zone-333/settings')) {
          return cfJsonResponse(400, { success: false, errors: [{ code: 1007, message: 'plan' }] });
        }
        if (method === 'PATCH' && url.endsWith('/zones/zone-333/settings/unsupported_opt')) {
          return cfJsonResponse(400, { success: false, errors: [{ code: 1007, message: 'not allowed' }] });
        }
        if (method === 'PATCH' && url.endsWith('/zones/zone-333/settings/websockets')) {
          return cfJsonResponse(200, { success: true, result: { id: 'websockets', value: 'on' } });
        }
        if (method === 'PUT' && url.includes('/rulesets/phases/http_request_cache_settings/entrypoint')) {
          return cfJsonResponse(200, { success: true, result: {} });
        }
        if (method === 'POST' && url.endsWith('/zones/zone-333/pagerules')) {
          return cfJsonResponse(200, { success: true, result: { id: 'pr-new' } });
        }
        return cfJsonResponse(404, { success: false, errors: [{ code: 404, message: 'not found' }] });
      }),
    );

    const svc = new CloudflareApiService(createMockVault(BASE_CFG));
    const imported = await svc.importBlueprint({
      blueprint: {
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        templatized: true,
        sourceDomainHint: null,
        tunnel: { routes: [], catchAllService: 'http_status:404', warpRoutingEnabled: null, privateRoutes: [] },
        dnsRecords: [],
        zoneSettings: null,
        zoneSettingsRaw: [
          { id: 'websockets', value: 'on' },
          { id: 'unsupported_opt', value: 'on' },
        ],
        accessApps: [],
        firewallRules: [],
        zoneLockdowns: [],
        uaRules: [],
        rulesets: [
          {
            phase: 'http_request_cache_settings',
            name: 'Cache',
            description: '',
            rules: [{ expression: '(http.host eq "{{DOMAIN}}")', action: 'set_cache_settings' }],
          },
        ],
        pageRules: [
          {
            targets: [{ target: 'url', constraint: { operator: 'matches', value: '{{DOMAIN}}/*' } }],
            actions: [{ id: 'always_use_https' }],
            priority: 1,
            status: 'active',
          },
        ],
        wafRules: [],
        coverage: [],
        warnings: [],
      },
      targetDomain: 'novo.org',
      mode: 'merge',
      sections: ['zoneSettings', 'rulesets', 'pageRules'],
    });

    expect(imported.ok).toBe(true);
    expect(imported.summary.zoneSettingsUpdated).toBe(1);
    expect(imported.summary.rulesetsApplied).toBe(1);
    expect(imported.summary.pageRulesCreated).toBe(1);
    expect(imported.warnings.some((w) => w.includes('unsupported_opt'))).toBe(true);
  });
});
