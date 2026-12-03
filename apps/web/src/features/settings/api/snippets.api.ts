import type { CommandSnippet, CreateSnippetBody, UpdateSnippetBody } from '@vmcontrol/shared';
import { apiClient } from '@/core/api/api-client';

export const snippetsApi = {
  list: () => apiClient.get<CommandSnippet[]>('/api/snippets'),
  create: (body: CreateSnippetBody) => apiClient.post<CommandSnippet>('/api/snippets', body),
  update: (id: string, body: UpdateSnippetBody) =>
    apiClient.put<CommandSnippet>(`/api/snippets/${id}`, body),
  remove: (id: string) => apiClient.delete<{ ok: boolean }>(`/api/snippets/${id}`),
};
