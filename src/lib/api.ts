const TOKEN_KEY = 'syncup_token_v1';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Private browsing may block storage. The app still works for this tab.
  }
}

type RequestOptions = Omit<RequestInit, 'body'> & { body?: unknown; skipAuth?: boolean };

export async function api<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, skipAuth, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);
  const token = getToken();
  if (token && !skipAuth) headers.set('Authorization', `Bearer ${token}`);
  let finalBody: BodyInit | undefined;
  if (body !== undefined) {
    if (body instanceof FormData) {
      finalBody = body;
    } else if (typeof body === 'string') {
      finalBody = body;
      if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    } else {
      headers.set('Content-Type', 'application/json');
      finalBody = JSON.stringify(body);
    }
  }
  let response: Response;
  try {
    response = await fetch(path, { ...rest, headers, body: finalBody });
  } catch {
    throw new ApiError('Could not reach the SyncUp host. Check that it is still running.', 0, 'NETWORK');
  }
  const contentType = response.headers.get('content-type') || '';
  let data: unknown = null;
  if (contentType.includes('application/json')) {
    data = await response.json().catch(() => null);
  } else if (response.ok) {
    data = await response.text().catch(() => '');
  }
  if (!response.ok) {
    const payload = (data && typeof data === 'object' ? data : {}) as { error?: string; code?: string };
    const message = payload.error || `Request failed (${response.status})`;
    if (response.status === 401 && token && !skipAuth) {
      window.dispatchEvent(new CustomEvent('syncup:unauthorized'));
    }
    throw new ApiError(message, response.status, payload.code);
  }
  return data as T;
}

export async function apiDownload(path: string): Promise<{ blob: Blob; filename: string }> {
  const token = getToken();
  let response: Response;
  try {
    response = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : undefined });
  } catch {
    throw new ApiError('Could not reach the SyncUp host.', 0, 'NETWORK');
  }
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try {
      const json = (await response.json()) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // ignore
    }
    throw new ApiError(message, response.status);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return { blob, filename: match?.[1] || 'syncup-backup.zip' };
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}
