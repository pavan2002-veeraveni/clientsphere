import axios, { type AxiosError } from 'axios';
import type { ApiErrorResponse, ApiSuccessResponse, PaginationMeta } from '@clientsphere/shared-types';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

let accessTokenMemory: string | null = null;

export function setAccessToken(token: string | null) {
  accessTokenMemory = token;
  if (typeof window !== 'undefined') {
    if (token) {
      sessionStorage.setItem('cs_access_token', token);
    } else {
      sessionStorage.removeItem('cs_access_token');
    }
  }
}

export function getAccessToken(): string | null {
  if (accessTokenMemory) return accessTokenMemory;
  if (typeof window !== 'undefined') {
    return sessionStorage.getItem('cs_access_token');
  }
  return null;
}

function getCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]!) : undefined;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 15000,
});

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiErrorResponse>) => {
    const original = error.config as (typeof error.config & { _retry?: boolean }) | undefined;
    if (
      error.response?.status === 401 &&
      original &&
      !original._retry &&
      !original.url?.includes('/auth/login') &&
      !original.url?.includes('/auth/refresh')
    ) {
      original._retry = true;
      try {
        if (!refreshPromise) {
          const csrf = getCookie('cs_csrf') || '';
          refreshPromise = axios
            .post<ApiSuccessResponse<{ accessToken: string }>>(
              `${API_BASE_URL}/auth/refresh`,
              {},
              {
                withCredentials: true,
                headers: { 'X-CSRF-Token': csrf },
              }
            )
            .then((res) => {
              const newToken = res.data.data.accessToken;
              setAccessToken(newToken);
              return newToken;
            })
            .catch(() => {
              setAccessToken(null);
              return null;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }
        const nextToken = await refreshPromise;
        if (nextToken) {
          original.headers.Authorization = `Bearer ${nextToken}`;
          return apiClient(original);
        }
      } catch {
        setAccessToken(null);
      }
    }
    return Promise.reject(error);
  }
);

export async function apiGet<T, M = PaginationMeta | null>(
  url: string,
  params?: Record<string, unknown>
): Promise<ApiSuccessResponse<T, M>> {
  const res = await apiClient.get<ApiSuccessResponse<T, M>>(url, { params });
  return res.data;
}

export async function apiPost<T, B = unknown>(
  url: string,
  body?: B
): Promise<ApiSuccessResponse<T>> {
  const res = await apiClient.post<ApiSuccessResponse<T>>(url, body);
  return res.data;
}

export async function apiPatch<T, B = unknown>(
  url: string,
  body?: B
): Promise<ApiSuccessResponse<T>> {
  const res = await apiClient.patch<ApiSuccessResponse<T>>(url, body);
  return res.data;
}

export async function apiDelete<T = null>(url: string): Promise<ApiSuccessResponse<T>> {
  const res = await apiClient.delete<ApiSuccessResponse<T>>(url);
  return res.data;
}

export function extractApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as ApiErrorResponse | undefined;
    if (data?.errors && data.errors.length > 0) {
      return `${data.message}: ${data.errors.map((e) => e.message).join(', ')}`;
    }
    return data?.message || err.message || 'Request failed';
  }
  return err instanceof Error ? err.message : 'Unexpected error';
}
