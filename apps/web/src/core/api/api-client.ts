import type { ErrorCode, ErrorResponse } from '@vmcontrol/shared';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR';
  readonly details?: unknown;

  constructor(status: number, code: ErrorCode | 'NETWORK_ERROR', message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type SudoRequestHandler = () => Promise<boolean>;
type UnauthorizedHandler = () => void;

let onSudoRequired: SudoRequestHandler | null = null;
let onUnauthorized: UnauthorizedHandler | null = null;

export function registerSudoRequiredHandler(handler: SudoRequestHandler | null): void {
  onSudoRequired = handler;
}

export function registerUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

export async function triggerSudoRequired(): Promise<boolean> {
  if (!onSudoRequired) return false;
  return onSudoRequired();
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipSudoRetry?: boolean;
}

async function executeFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, skipSudoRetry, headers: rawHeaders, ...fetchInit } = options;
  const headers = new Headers(rawHeaders);
  const hasJsonBody = body !== undefined && !(body instanceof FormData);

  if (hasJsonBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...fetchInit,
      headers,
      credentials: 'include',
      body: hasJsonBody
        ? JSON.stringify(body)
        : (body as BodyInit | null | undefined),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Falha de conexão com a API do painel.');
  }

  if (response.ok) {
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiClientError(
        response.status,
        'INTERNAL_ERROR',
        'Resposta inesperada do servidor (sessão expirada ou redirecionamento HTML).',
      );
    }
  }

  let parsed: Partial<ErrorResponse> = {};
  try {
    parsed = (await response.json()) as Partial<ErrorResponse>;
  } catch {
    // Corpo não JSON
  }

  const code = parsed.code ?? 'INTERNAL_ERROR';
  const message = parsed.message ?? `Erro HTTP ${response.status}`;

  // Se o servidor exigir modo elevado, abre automaticamente o modal de PIN e repete a requisição
  if (response.status === 403 && code === 'SUDO_REQUIRED' && !skipSudoRetry && onSudoRequired) {
    const unlocked = await onSudoRequired();
    if (unlocked) {
      return executeFetch<T>(path, { ...options, skipSudoRetry: true });
    }
  }

  if (
    response.status === 401 &&
    onUnauthorized &&
    !path.startsWith('/api/auth/local/login') &&
    !path.startsWith('/api/auth/local/setup') &&
    !path.startsWith('/api/auth/session')
  ) {
    onUnauthorized();
  }

  throw new ApiClientError(response.status, code, message, parsed.details);
}

function parseDownloadFileName(headerValue: string | null, fallback: string): string {
  if (!headerValue) return fallback;
  const utf8Match = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(headerValue);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim());
      if (decoded) return decoded;
    } catch {
      // ignora encoding malformado
    }
  }
  const plainMatch = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(headerValue);
  if (plainMatch?.[1]?.trim()) {
    return plainMatch[1].trim();
  }
  return fallback;
}

async function executeDownload(
  path: string,
  fallbackFileName: string,
  skipSudoRetry = false,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'GET',
      credentials: 'include',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Falha de conexão com a API do painel.');
  }

  if (response.ok) {
    const fileName = parseDownloadFileName(
      response.headers.get('content-disposition'),
      fallbackFileName,
    );
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
    return fileName;
  }

  let parsed: Partial<ErrorResponse> = {};
  try {
    parsed = (await response.json()) as Partial<ErrorResponse>;
  } catch {
    // Corpo não JSON
  }

  const code = parsed.code ?? 'INTERNAL_ERROR';
  const message = parsed.message ?? `Erro HTTP ${response.status}`;

  if (response.status === 403 && code === 'SUDO_REQUIRED' && !skipSudoRetry && onSudoRequired) {
    const unlocked = await onSudoRequired();
    if (unlocked) {
      return executeDownload(path, fallbackFileName, true);
    }
  }

  if (response.status === 401 && onUnauthorized) {
    onUnauthorized();
  }

  throw new ApiClientError(response.status, code, message, parsed.details);
}

export const apiClient = {
  get: <T>(path: string, options?: RequestOptions) =>
    executeFetch<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    executeFetch<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    executeFetch<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    executeFetch<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T>(path: string, options?: RequestOptions) =>
    executeFetch<T>(path, { ...options, method: 'DELETE' }),
  downloadFile: (path: string, fallbackFileName: string) =>
    executeDownload(path, fallbackFileName),
};
