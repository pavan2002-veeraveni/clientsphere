'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  BarChart3,
  Bell,
  Building2,
  CheckSquare,
  Contact2,
  GitBranch,
  Kanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Plug,
  Search,
  Settings,
  TrendingUp,
  Upload,
  UserPlus,
  Workflow,
  X,
} from 'lucide-react';
import { useAuth } from '@/providers/app-providers';
import { useMarkNotificationRead, useNotifications } from '@/hooks/use-crm';
import { cn, formatDateTime } from '@/lib/utils';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/leads', label: 'Leads', icon: UserPlus },
  { href: '/contacts', label: 'Contacts', icon: Contact2 },
  { href: '/companies', label: 'Companies', icon: Building2 },
  { href: '/opportunities', label: 'Opportunities', icon: GitBranch },
  { href: '/pipelines', label: 'Pipelines', icon: Kanban },
  { href: '/activities', label: 'Activities', icon: Activity },
  { href: '/tasks', label: 'Tasks', icon: CheckSquare },
  { href: '/imports', label: 'CSV Imports', icon: Upload },
  { href: '/automation', label: 'Automation', icon: Workflow },
  { href: '/forecasting', label: 'Forecasting', icon: TrendingUp },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/integrations', label: 'Integrations', icon: Plug },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isLoading, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const notificationsQuery = useNotifications(!!user);
  const markReadMutation = useMarkNotificationRead();
  const unreadCount = (notificationsQuery.data ?? []).filter((n) => !n.readAt).length;

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace('/login');
    }
  }, [isLoading, user, router]);

  if (isLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
        Loading ClientSphere workspace...
      </div>
    );
  }

  const segments = pathname.split('/').filter(Boolean);

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchTerm.trim()) {
      router.push(`/leads?search=${encodeURIComponent(searchTerm.trim())}`);
    }
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-slate-950 text-slate-100 transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800 px-5">
          <Link href="/dashboard" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-sm font-bold text-white">
              CS
            </span>
            <span>ClientSphere</span>
          </Link>
          <button
            className="rounded p-1 text-slate-400 hover:text-white lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-slate-800 px-5 py-3">
          <p className="text-[11px] uppercase tracking-wider text-slate-400">Tenant Organization</p>
          <p className="truncate text-sm font-medium text-white">{user.organizationName}</p>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="CRM Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-white">
                {user.firstName} {user.lastName}
              </p>
              <p className="truncate text-xs text-slate-400">{user.roles.join(', ')}</p>
            </div>
            <button
              onClick={() => void logout()}
              className="rounded-md p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 text-sm text-slate-500 sm:flex">
              <Link href="/dashboard" className="hover:text-slate-900">
                ClientSphere
              </Link>
              {segments.map((seg, i) => (
                <React.Fragment key={seg}>
                  <span>/</span>
                  <span className={i === segments.length - 1 ? 'font-medium text-slate-900 capitalize' : 'capitalize'}>
                    {seg}
                  </span>
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <form onSubmit={handleGlobalSearch} className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search leads, companies..."
                aria-label="Global CRM Search"
                className="h-9 w-full rounded-md border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </form>
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative rounded-md p-2 text-slate-600 hover:bg-slate-100"
                aria-label="Notifications"
              >
                <Bell className="h-5 w-5" />
                {unreadCount > 0 ? (
                  <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                ) : null}
              </button>
              {notifOpen ? (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-lg z-50">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Notifications ({unreadCount} unread)
                  </p>
                  {(notificationsQuery.data ?? []).length === 0 ? (
                    <p className="text-xs text-slate-500 py-2">No notifications yet.</p>
                  ) : (
                    <ul className="max-h-64 space-y-2 overflow-y-auto text-xs">
                      {(notificationsQuery.data ?? []).slice(0, 8).map((n) => (
                        <li
                          key={n.id}
                          className={`rounded-lg border p-2 ${n.readAt ? 'border-slate-100 bg-white' : 'border-blue-200 bg-blue-50/50'}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-slate-900">{n.title}</span>
                            {!n.readAt ? (
                              <button
                                onClick={() => markReadMutation.mutate(n.id)}
                                className="text-[11px] text-blue-700 hover:underline shrink-0"
                              >
                                Mark read
                              </button>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-slate-600">{n.message}</p>
                          <p className="mt-0.5 text-[10px] text-slate-400">{formatDateTime(n.createdAt)}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
