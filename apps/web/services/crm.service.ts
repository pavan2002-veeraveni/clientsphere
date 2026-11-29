import { apiGet, apiPatch, apiPost, apiDelete } from '@/lib/api-client';
import type { NotificationItem, RepPerformanceItem, SessionItem } from '@/types/crm';

export const crmService = {
  listNotifications: async () => (await apiGet<NotificationItem[]>('/organizations/notifications')).data,
  markNotificationRead: (id: string) => apiPost(`/organizations/notifications/${id}/read`),
  listSessions: async () => (await apiGet<SessionItem[]>('/auth/sessions')).data,
  revokeSession: (id: string) => apiDelete(`/auth/sessions/${id}`),
  getRepPerformance: async () => (await apiGet<RepPerformanceItem[]>('/analytics/rep-performance')).data,
  updateOrganization: (body: { name?: string }) => apiPatch('/organizations/current', body),
  updateUserStatus: (userId: string, status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED') =>
    apiPatch(`/organizations/users/${userId}/status`, { status }),
};
