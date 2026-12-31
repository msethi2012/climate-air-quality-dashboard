export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const TOKEN_KEY = 'clearsky.token';

export async function api<T>(path: string, options: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch('/api' + path, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (response.status === 204) return undefined as T;
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ApiError(response.status, 'The server returned an unexpected response.');
  }
  if (!response.ok) {
    if (response.status === 401 && token) window.dispatchEvent(new Event('clearsky:unauthorized'));
    const message = (data as { error?: { message?: string } }).error?.message;
    throw new ApiError(response.status, message ?? 'Request failed.');
  }
  return data as T;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export function locationQuery(l: { name: string; country: string; latitude: number; longitude: number }): string {
  return new URLSearchParams({
    name: l.name,
    country: l.country,
    latitude: String(l.latitude),
    longitude: String(l.longitude),
  }).toString();
}
