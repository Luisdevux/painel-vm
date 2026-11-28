import type { CommandSnippet, CreateSnippetBody } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const snippetsApi = {
  list: () => apiClient.get<CommandSnippet[]>('/api/snippets'),
  create: (body: CreateSnippetBody) => apiClient.post<CommandSnippet>('/api/snippets', body),
  remove: (id: string) => apiClient.delete<{ ok: boolean }>(`/api/snippets/${id}`),
};
