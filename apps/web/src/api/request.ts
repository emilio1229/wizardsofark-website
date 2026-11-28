const api = (import.meta.env.VITE_API_URL || '/api/v1').replace(/\/$/, '');

export class ApiRequestError extends Error {
  constructor(public status: number, public retryAfter: number, message: string) {
    super(message);
  }
}

export async function requestJson<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(api + path, {
    credentials: 'include',
    cache: 'no-store',
    ...options,
    headers: options?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  if (response.status === 204) return undefined as T;
  const body = await response.json();
  if (!response.ok) {
    throw new ApiRequestError(
      response.status,
      Number(response.headers.get('Retry-After') || 60),
      response.status < 500 ? body.message ?? 'Request failed' : 'The service is temporarily unavailable.',
    );
  }
  return body.data;
}
