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
});
