import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiClient, registerSudoRequiredHandler } from './api-client';

describe('apiClient', () => {
  afterEach(() => {
    registerSudoRequiredHandler(null);
    vi.restoreAllMocks();
  });

  it('executa retry automático após desbloqueio de PIN em 403 SUDO_REQUIRED', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'SUDO_REQUIRED', message: 'PIN obrigatório' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const sudoHandler = vi.fn(async () => true);
    registerSudoRequiredHandler(sudoHandler);

    const res = await apiClient.post<{ ok: boolean }>('/api/k8s/namespaces', { name: 'demo' });
    expect(res).toEqual({ ok: true });
    expect(sudoHandler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('lança ApiClientError quando o usuário cancela o modal de PIN', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ code: 'SUDO_REQUIRED', message: 'PIN obrigatório' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    registerSudoRequiredHandler(async () => false);

    await expect(apiClient.delete('/api/k8s/namespaces/demo')).rejects.toThrow(ApiClientError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('não injeta Content-Type JSON ao enviar FormData', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const form = new FormData();
    form.append('file', new Blob(['abc']), 'test.txt');
    await apiClient.post('/api/files/upload', form);

    const init = fetchMock.mock.calls[0]?.[1];
    const headers = init?.headers as Headers;
    expect(headers.has('Content-Type')).toBe(false);
    expect(init?.body).toBe(form);
  });
});
