'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import type { AuthUserDto } from '@clientsphere/shared-types';
import { apiGet, apiPost, getAccessToken, setAccessToken } from '@/lib/api-client';

interface ToastItem {
  id: string;
  title: string;
  variant: 'default' | 'success' | 'error';
}

interface AuthContextValue {
  user: AuthUserDto | null;
  isLoading: boolean;
  setAuthenticated: (token: string, user: AuthUserDto) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const ToastContext = createContext<{ pushToast: (title: string, variant?: ToastItem['variant']) => void } | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AppProviders');
  return ctx;
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside AppProviders');
  return ctx;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center p-8 bg-slate-50">
          <div className="max-w-md rounded-lg border border-red-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-red-700">Unexpected Interface Error</h2>
            <p className="mt-2 text-sm text-slate-600">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            retry: 1,
          },
        },
      })
  );
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const router = useRouter();

  const pushToast = useCallback((title: string, variant: ToastItem['variant'] = 'default') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, title, variant }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const refreshUser = useCallback(async () => {
    const token = getAccessToken();
    if (!token) {
      setUser(null);
      setIsLoading(false);
      return;
    }
    try {
      const res = await apiGet<AuthUserDto>('/auth/me');
      setUser(res.data);
    } catch {
      setAccessToken(null);
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const setAuthenticated = useCallback((token: string, authUser: AuthUserDto) => {
    setAccessToken(token);
    setUser(authUser);
    setIsLoading(false);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiPost('/auth/logout');
    } catch {
      // Clear local session regardless
    }
    setAccessToken(null);
    setUser(null);
    queryClient.clear();
    router.push('/login');
  }, [queryClient, router]);

  const hasPermission = useCallback(
    (perm: string) => {
      if (!user) return false;
      if (user.roles.includes('CRM_ADMIN')) return true;
      return user.permissions.includes(perm);
    },
    [user]
  );

  return (
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastContext.Provider value={{ pushToast }}>
          <AuthContext.Provider
            value={{ user, isLoading, setAuthenticated, logout, refreshUser, hasPermission }}
          >
            {children}
            <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2" aria-live="polite">
              {toasts.map((t) => (
                <div
                  key={t.id}
                  className={`rounded-lg border px-4 py-3 text-sm font-medium shadow-lg transition ${
                    t.variant === 'error'
                      ? 'border-red-300 bg-red-50 text-red-900'
                      : t.variant === 'success'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-900'
                  }`}
                >
                  {t.title}
                </div>
              ))}
            </div>
          </AuthContext.Provider>
        </ToastContext.Provider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
