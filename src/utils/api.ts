import type { UserAccount } from '../types/game';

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

export function setCachedUser(user: UserAccount | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (user) {
      localStorage.setItem('ldf_user_cache', JSON.stringify(user));
    } else {
      localStorage.removeItem('ldf_user_cache');
    }
  } catch {
    // ignore storage quota errors
  }
}

export function getCachedUser(): UserAccount | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('ldf_user_cache');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserAccount;
    return parsed && typeof parsed.id === 'string' ? parsed : null;
  } catch {
    return null;
  }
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
