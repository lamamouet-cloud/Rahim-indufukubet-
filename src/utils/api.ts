let memoryBearerToken: string | null =
  typeof window !== 'undefined' ? localStorage.getItem('ldf_token') : null;

export function setAuthToken(token: string | null): void {
  memoryBearerToken = token;
  if (typeof window !== 'undefined') {
    if (token) {
      localStorage.setItem('ldf_token', token);
    } else {
      localStorage.removeItem('ldf_token');
    }
  }
}

export function getAuthToken(): string | null {
  if (!memoryBearerToken && typeof window !== 'undefined') {
    memoryBearerToken = localStorage.getItem('ldf_token');
  }
  return memoryBearerToken;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (memoryBearerToken) {
    headers.Authorization = `Bearer ${memoryBearerToken}`;
  }

  const res = await fetch(path, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Erreur serveur (${res.status})`);
  }
  return data;
}
