'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  Building2,
  CheckCircle2,
  Contact2,
  DollarSign,
  TrendingUp,
  UserPlus,
  Zap,
} from 'lucide-react';
import type { DashboardSummaryDto } from '@clientsphere/shared-types';
import { apiGet, extractApiError } from '@/lib/api-client';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, Skeleton } from '@/components/ui/input';

export default function DashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: async () => (await apiGet<DashboardSummaryDto>('/analytics/dashboard')).data,
  });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />;
  }

  const kpis = [
    { label: 'Total Leads', value: data.totalLeads, sub: `${data.qualifiedLeads} qualified`, icon: UserPlus },
    { label: 'Contacts', value: data.totalContacts, sub: 'Multi-company graph', icon: Contact2 },
    { label: 'Companies', value: data.totalCompanies, sub: 'Active org accounts', icon: Building2 },
    { label: 'Open Opportunities', value: data.openOpportunities, sub: `${data.conversionRate}% win rate`, icon: CheckCircle2 },
    { label: 'Open Pipeline Value', value: formatCurrency(data.pipelineValue), sub: `${formatCurrency(data.weightedPipelineValue)} weighted`, icon: DollarSign },
    { label: 'Closed Won Revenue', value: formatCurrency(data.wonRevenue), sub: 'Recognized won deals', icon: TrendingUp },
    { label: 'Monthly Sales Velocity', value: formatCurrency(data.salesVelocity), sub: 'Projected 30d run-rate', icon: Zap },
    { label: 'Pending Tasks', value: data.upcomingActivitiesCount, sub: 'Open follow-ups', icon: Activity },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Executive CRM Overview</h1>
        <p className="text-sm text-slate-500">
          Real-time pipeline health, revenue velocity, and customer engagement metrics.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label}>
              <CardContent className="flex items-start justify-between pt-5">
                <div>
                  <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900">{kpi.value}</p>
                  <p className="mt-1 text-xs text-slate-500">{kpi.sub}</p>
                </div>
                <div className="rounded-lg bg-blue-50 p-2 text-blue-700">
                  <Icon className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Pipeline Value by Stage (Unweighted vs Weighted)</CardTitle>
          </CardHeader>
          <CardContent className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.stageBreakdown}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="stageName" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="value" name="Total Value" fill="#2563eb" radius={[4, 4, 0, 0]} />
                <Bar dataKey="weightedValue" name="Weighted Value" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Activity Timeline</CardTitle>
          </CardHeader>
          <CardContent>
            {data.recentActivities.length === 0 ? (
              <p className="text-sm text-slate-500">No recent activities logged yet.</p>
            ) : (
              <ul className="space-y-4">
                {data.recentActivities.map((act) => (
                  <li key={act.id} className="border-l-2 border-blue-600 pl-3">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="info">{act.type}</Badge>
                      <span className="text-[11px] text-slate-400">{formatDateTime(act.occurredAt)}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-slate-900">{act.subject}</p>
                    <p className="text-xs text-slate-500">by {act.actorName}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
