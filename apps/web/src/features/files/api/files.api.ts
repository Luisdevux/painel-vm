import type {
  ErrorCode,
  FileBatchBody,
  FileChmodBody,
  FileDeleteBody,
  FileExtractBody,
  FileListResponse,
  FileMkdirBody,
  FileReadResponse,
  FileRenameBody,
  FileSearchResponse,
  FileWriteBody,
} from '@vmcontrol/shared';
import { ApiClientError, apiClient, triggerSudoRequired } from '@/core/api/api-client';

export async function uploadMultipartWithProgress<T>(
  url: string,
  file: File,
  onProgress?: (percent: number) => void,
  skipSudoRetry = false,
): Promise<T> {
  const attempt = () =>
    new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url, true);
      xhr.withCredentials = true;

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100));
        }
      };

      xhr.onload = () => {
        let data: unknown = null;
        try {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          data = null;
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data as T);
          return;
        }

        const payload = (data ?? {}) as { code?: ErrorCode; message?: string };
        reject(
          new ApiClientError(
            xhr.status,
            payload.code ?? 'INTERNAL_ERROR',
            payload.message ?? `Falha no upload (HTTP ${xhr.status}).`,
          ),
        );
      };

      xhr.onerror = () => reject(new ApiClientError(0, 'NETWORK_ERROR', 'Erro de rede durante o upload.'));

      const form = new FormData();
      form.append('file', file, file.name);
      xhr.send(form);
    });

  try {
    return await attempt();
  } catch (err) {
    if (
      !skipSudoRetry &&
      err instanceof ApiClientError &&
      err.status === 403 &&
      err.code === 'SUDO_REQUIRED'
    ) {
      const unlocked = await triggerSudoRequired();
      if (unlocked) {
        onProgress?.(0);
        return uploadMultipartWithProgress<T>(url, file, onProgress, true);
      }
    }
    throw err;
  }
}

export const filesApi = {
  list: (dirPath: string, rootMode: boolean) =>
    apiClient.get<FileListResponse>(
      `/api/files/list?path=${encodeURIComponent(dirPath)}&rootMode=${rootMode ? 'true' : 'false'}`,
    ),
  read: (filePath: string, rootMode: boolean) =>
    apiClient.get<FileReadResponse>(
      `/api/files/read?path=${encodeURIComponent(filePath)}&rootMode=${rootMode ? 'true' : 'false'}`,
    ),
  search: (dirPath: string, q: string, rootMode: boolean) =>
    apiClient.get<FileSearchResponse>(
      `/api/files/search?path=${encodeURIComponent(dirPath)}&q=${encodeURIComponent(q)}&rootMode=${rootMode ? 'true' : 'false'}`,
    ),
  write: (body: FileWriteBody) =>
    apiClient.post<{ path: string; sizeBytes: number }>('/api/files/write', body),
  mkdir: (body: FileMkdirBody) => apiClient.post<{ path: string }>('/api/files/mkdir', body),
  rename: (body: FileRenameBody) =>
    apiClient.post<{ fromPath: string; toPath: string }>('/api/files/rename', body),
  delete: (body: FileDeleteBody) => apiClient.post<{ ok: boolean }>('/api/files/delete', body),
  chmod: (body: FileChmodBody) =>
    apiClient.post<{ path: string; modeOctal: string }>('/api/files/chmod', body),
  extract: (body: FileExtractBody) =>
    apiClient.post<{ extractedTo: string; entriesCount: number }>('/api/files/extract', body),
  downloadUrl: (filePath: string, rootMode: boolean) =>
    `/api/files/download?path=${encodeURIComponent(filePath)}&rootMode=${rootMode ? 'true' : 'false'}`,
  previewUrl: (filePath: string, rootMode: boolean) =>
    `/api/files/preview?path=${encodeURIComponent(filePath)}&rootMode=${rootMode ? 'true' : 'false'}`,
  batch: (body: FileBatchBody) =>
    apiClient.post<{ action: string; processed: number; errors: string[] }>('/api/files/batch', body),
  downloadBatchZip: async (paths: string[], rootMode: boolean, skipSudoRetry = false): Promise<void> => {
    const res = await fetch('/api/files/batch/zip', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths, rootMode }),
    });
    if (!res.ok) {
      let payload: { code?: ErrorCode; message?: string } = {};
      try {
        payload = (await res.json()) as { code?: ErrorCode; message?: string };
      } catch {
        // noop
      }
      if (!skipSudoRetry && res.status === 403 && payload.code === 'SUDO_REQUIRED') {
        const unlocked = await triggerSudoRequired();
        if (unlocked) {
          return filesApi.downloadBatchZip(paths, rootMode, true);
        }
      }
      throw new ApiClientError(
        res.status,
        payload.code ?? 'INTERNAL_ERROR',
        payload.message ?? 'Falha ao gerar ZIP da seleção.',
      );
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `selecao-${paths.length}-itens.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  upload: (
    dirPath: string,
    rootMode: boolean,
    file: File,
    onProgress?: (percent: number) => void,
  ) =>
    uploadMultipartWithProgress<{ path: string; name: string; sizeBytes: number }>(
      `/api/files/upload?path=${encodeURIComponent(dirPath)}&rootMode=${rootMode ? 'true' : 'false'}`,
      file,
      onProgress,
    ),
};
