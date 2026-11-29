import type { AuthUserDto, DashboardSummaryDto } from '@clientsphere/shared-types';

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  category: string;
  readAt: string | null;
  createdAt: string;
}

export interface SessionItem {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
}

export interface RepPerformanceItem {
  userId: string;
  name: string;
  jobTitle: string | null;
  wonCount: number;
  wonRevenue: number;
  openCount: number;
  openPipeline: number;
  weightedPipeline: number;
  activitiesLogged: number;
}

export type { AuthUserDto, DashboardSummaryDto };
