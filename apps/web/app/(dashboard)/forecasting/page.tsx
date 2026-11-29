'use client';

import React, { useState } from 'react';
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
import { apiGet, extractApiError } from '@/lib/api-client';
import { formatCurrency } from '@/lib/utils';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, Select, Skeleton } from '@/components/ui/input';

interface ForecastData {
  periods: Array<{ id: string; name: string }>;
  forecast: {
    period_name: string;
    actual_revenue: number;
    open_pipeline: number;
    weighted_revenue: number;
    historical_win_rate: number;
    projected_revenue: number;
    target_amount: number;
    target_attainment_pct: number;
    formula: string;
    assumptions: string[];
    by_owner: Array<{
      key: string;
      label: string;
      actual_revenue: number;
      open_pipeline: number;
      weighted_revenue: number;
      projected_revenue: number;
    }>;
  };
}

export default function ForecastingPage() {
  const [periodId, setPeriodId] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['forecasting', periodId],
    queryFn: async () =>
      (await apiGet<ForecastData>('/forecasting', periodId ? { periodId } : undefined)).data,
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error || !data) return <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />;

  const fc = data.forecast;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Revenue Forecasting</h1>
          <p className="text-sm text-slate-500">
            Weighted pipeline, closed-won actuals, historical win adjustment, and quota attainment.
          </p>
        </div>
        <Select className="w-48" value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
          <option value="">Default Period</option>
          {data.periods.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-slate-500">Actual Closed Won</p>
            <p className="mt-1 text-2xl font-bold text-emerald-700">{formatCurrency(fc.actual_revenue)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-slate-500">Unweighted Open Pipeline</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{formatCurrency(fc.open_pipeline)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-slate-500">Weighted Pipeline</p>
            <p className="mt-1 text-2xl font-bold text-blue-700">{formatCurrency(fc.weighted_revenue)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs text-slate-500">Projected Period Revenue</p>
            <p className="mt-1 text-2xl font-bold text-indigo-700">{formatCurrency(fc.projected_revenue)}</p>
            <Badge className="mt-1" variant="info">{fc.target_attainment_pct}% of target</Badge>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Rep & Team Forecast Breakdown</CardTitle>
        </CardHeader>
        <CardContent className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={fc.by_owner}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 12 }} />
              <YAxis tick={{ fontSize: 12 }} />
              <Tooltip />
              <Bar dataKey="actual_revenue" name="Actual Won" fill="#10b981" />
              <Bar dataKey="weighted_revenue" name="Weighted Open" fill="#3b82f6" />
              <Bar dataKey="projected_revenue" name="Projected Total" fill="#6366f1" />
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Model Formula & Assumptions</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-slate-700">
          <p className="rounded bg-slate-100 p-2.5 font-mono text-xs">{fc.formula}</p>
          <ul className="list-disc pl-5 text-xs space-y-1 text-slate-600">
            {fc.assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
