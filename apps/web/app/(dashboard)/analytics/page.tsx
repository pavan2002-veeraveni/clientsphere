'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart, Bar, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiGet, extractApiError } from '@/lib/api-client';
import { formatCurrency } from '@/lib/utils';
import { crmService } from '@/services/crm.service';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, Skeleton } from '@/components/ui/input';

interface ConversionResponse {
  total_opportunities: number;
  overall_win_rate_pct: number;
  stages: Array<{ stage_name: string; opportunity_count: number; total_amount: number; conversion_from_previous_pct: number }>;
}

interface VelocityResponse {
  open_opportunities_count: number;
  average_deal_size: number;
  win_rate_decimal: number;
  average_sales_cycle_days: number;
  daily_sales_velocity: number;
  monthly_sales_velocity: number;
}

interface PriorityResponse {
  prioritized_leads: Array<{
    lead_id: string;
    score: number;
    category: string;
    priority_rank: number;
    priority_score: number;
    recommended_action: string;
    reasons: string[];
  }>;
}

export default function AnalyticsPage() {
  const convQuery = useQuery({
    queryKey: ['analytics-conversion'],
    queryFn: async () => (await apiGet<ConversionResponse>('/analytics/pipeline-conversion')).data,
  });
  const velQuery = useQuery({
    queryKey: ['analytics-velocity'],
    queryFn: async () => (await apiGet<VelocityResponse>('/analytics/sales-velocity')).data,
  });
  const prioQuery = useQuery({
    queryKey: ['analytics-priority'],
    queryFn: async () => (await apiGet<PriorityResponse>('/analytics/lead-priority')).data,
  });
  const repQuery = useQuery({
    queryKey: ['analytics-rep-performance'],
    queryFn: crmService.getRepPerformance,
  });

  if (convQuery.isLoading || velQuery.isLoading || prioQuery.isLoading || repQuery.isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }
  if (convQuery.error || velQuery.error || prioQuery.error || repQuery.error) {
    return <ErrorState message={extractApiError(convQuery.error || velQuery.error || prioQuery.error || repQuery.error)} />;
  }

  const vel = velQuery.data!;
  const conv = convQuery.data!;
  const prio = prioQuery.data!;
  const reps = repQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Sales Intelligence & Analytics</h1>
        <p className="text-sm text-slate-500">
          FastAPI-computed pipeline conversion funnel, sales velocity, representative performance, and lead priority.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <Card><CardContent className="pt-5"><p className="text-xs text-slate-500">Overall Win Rate</p><p className="mt-1 text-2xl font-bold">{conv.overall_win_rate_pct}%</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-xs text-slate-500">Average Deal Size</p><p className="mt-1 text-2xl font-bold">{formatCurrency(vel.average_deal_size)}</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-xs text-slate-500">Avg Sales Cycle</p><p className="mt-1 text-2xl font-bold">{vel.average_sales_cycle_days} days</p></CardContent></Card>
        <Card><CardContent className="pt-5"><p className="text-xs text-slate-500">Monthly Velocity</p><p className="mt-1 text-2xl font-bold text-blue-700">{formatCurrency(vel.monthly_sales_velocity)}</p></CardContent></Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Pipeline Stage Conversion (%)</CardTitle></CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={conv.stages}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="stage_name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="conversion_from_previous_pct" name="Conversion %" fill="#2563eb" />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Prioritized Lead Action Queue</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {prio.prioritized_leads.slice(0, 6).map((item) => (
              <div key={item.lead_id} className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">#{item.priority_rank} · Lead {item.lead_id.slice(0, 8)}</span>
                  <Badge variant={item.category === 'HOT' ? 'success' : 'info'}>
                    Score {item.score} · Priority {item.priority_score}
                  </Badge>
                </div>
                <p className="mt-1 font-medium text-blue-700">{item.recommended_action}</p>
                <p className="mt-0.5 text-slate-500">{item.reasons.join(' · ')}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Representative Performance Leaderboard</CardTitle></CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-2.5">Representative</th>
                  <th className="px-4 py-2.5">Deals Won</th>
                  <th className="px-4 py-2.5">Won Revenue</th>
                  <th className="px-4 py-2.5">Open Pipeline</th>
                  <th className="px-4 py-2.5">Weighted Pipeline</th>
                  <th className="px-4 py-2.5">Activities</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reps.map((r) => (
                  <tr key={r.userId}>
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-slate-500">{r.jobTitle || '—'}</div>
                    </td>
                    <td className="px-4 py-2.5">{r.wonCount}</td>
                    <td className="px-4 py-2.5 font-semibold text-emerald-700">{formatCurrency(r.wonRevenue)}</td>
                    <td className="px-4 py-2.5">{formatCurrency(r.openPipeline)} ({r.openCount})</td>
                    <td className="px-4 py-2.5 text-blue-700">{formatCurrency(r.weightedPipeline)}</td>
                    <td className="px-4 py-2.5"><Badge>{r.activitiesLogged}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
