'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createCompanySchema } from '@clientsphere/validation';
import type { z } from 'zod';
import { Pencil, Plus } from 'lucide-react';
import { apiGet, apiPatch, apiPost, extractApiError } from '@/lib/api-client';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Input, Modal, Skeleton } from '@/components/ui/input';

type CompanyForm = z.infer<typeof createCompanySchema>;

interface CompanyItem {
  id: string;
  name: string;
  domain: string | null;
  industry: string | null;
  employeeCount: number | null;
  annualRevenue: string | number | null;
  city: string | null;
  country: string | null;
  version: number;
  _count?: { contacts: number; opportunities: number };
  contacts?: Array<{ role: string | null; contact: { id: string; firstName: string; lastName: string; email: string | null } }>;
  opportunities?: Array<{ opportunity: { id: string; name: string; amount: string | number; stage: { name: string } } }>;
  activityAssociations?: Array<{
    activity: { id: string; type: string; subject: string; occurredAt: string };
  }>;
}

export default function CompaniesPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editIndustry, setEditIndustry] = useState('');
  const [editEmployees, setEditEmployees] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['companies', search],
    queryFn: () => apiGet<CompanyItem[]>('/companies', { limit: 50, ...(search ? { search } : {}) }),
  });

  const detailQuery = useQuery({
    queryKey: ['company-detail', selectedId],
    enabled: !!selectedId,
    queryFn: async () => (await apiGet<CompanyItem>(`/companies/${selectedId}`)).data,
  });

  const { register, handleSubmit, reset, formState: { errors } } = useForm<CompanyForm>({
    resolver: zodResolver(createCompanySchema),
  });

  const createMutation = useMutation({
    mutationFn: (payload: CompanyForm) => apiPost('/companies', payload),
    onSuccess: () => {
      pushToast('Company created', 'success');
      reset();
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const editMutation = useMutation({
    mutationFn: (d: { id: string; version: number }) =>
      apiPatch(`/companies/${d.id}`, {
        industry: editIndustry || undefined,
        employeeCount: editEmployees ? Number(editEmployees) : undefined,
        version: d.version,
      }),
    onSuccess: () => {
      pushToast('Company updated', 'success');
      setEditOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['company-detail', selectedId] });
      void queryClient.invalidateQueries({ queryKey: ['companies'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const companies = data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Companies</h1>
          <p className="text-sm text-slate-500">Enterprise accounts with associated stakeholders, opportunities, and activity history.</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New Company
        </Button>
      </div>

      <Card>
        <CardContent className="pt-5">
          <Input placeholder="Search company name, domain, or industry..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </CardContent>
      </Card>

      {isLoading ? (
        <Skeleton className="h-56 w-full" />
      ) : error ? (
        <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />
      ) : companies.length === 0 ? (
        <EmptyState title="No companies found" description="Add your first enterprise account." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Industry</th>
                  <th className="px-4 py-3">Employees</th>
                  <th className="px-4 py-3">Contacts</th>
                  <th className="px-4 py-3">Deals</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companies.map((co) => (
                  <tr key={co.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <button className="font-medium text-blue-700 hover:underline" onClick={() => setSelectedId(co.id)}>
                        {co.name}
                      </button>
                      <div className="text-xs text-slate-500">{co.domain || '—'}</div>
                    </td>
                    <td className="px-4 py-3">{co.industry || '—'}</td>
                    <td className="px-4 py-3">{co.employeeCount ?? '—'}</td>
                    <td className="px-4 py-3"><Badge>{co._count?.contacts ?? 0}</Badge></td>
                    <td className="px-4 py-3"><Badge variant="info">{co._count?.opportunities ?? 0}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Company">
        <form onSubmit={handleSubmit((v) => createMutation.mutate(v))} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium">Company Name</label>
            <Input {...register('name')} />
            {errors.name ? <p className="text-xs text-red-600">{errors.name.message}</p> : null}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input placeholder="Domain (acme.com)" {...register('domain')} />
            <Input placeholder="Industry" {...register('industry')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input type="number" placeholder="Employee Count" {...register('employeeCount')} />
            <Input type="number" placeholder="Annual Revenue ($)" {...register('annualRevenue')} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={createMutation.isPending}>Save Company</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!selectedId} onClose={() => setSelectedId(null)} title="Company Profile">
        {detailQuery.isLoading || !detailQuery.data ? (
          <Skeleton className="h-44 w-full" />
        ) : (
          <div className="space-y-4 text-sm">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-semibold">{detailQuery.data.name}</h3>
                <p className="text-xs text-slate-500">
                  {detailQuery.data.industry || 'Industry unset'} · {detailQuery.data.domain || 'No domain'} · {detailQuery.data.employeeCount ?? '—'} employees
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditIndustry(detailQuery.data.industry || '');
                  setEditEmployees(detailQuery.data.employeeCount ? String(detailQuery.data.employeeCount) : '');
                  setEditOpen(true);
                }}
              >
                <Pencil className="h-3.5 w-3.5" /> Edit
              </Button>
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-slate-600">Contacts</h4>
              <ul className="space-y-1">
                {(detailQuery.data.contacts ?? []).map((item) => (
                  <li key={item.contact.id} className="rounded border border-slate-100 px-3 py-1.5">
                    {item.contact.firstName} {item.contact.lastName}{' '}
                    <span className="text-xs text-slate-500">({item.role || 'Stakeholder'})</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-slate-600">Opportunities</h4>
              <ul className="space-y-1">
                {(detailQuery.data.opportunities ?? []).map((item) => (
                  <li key={item.opportunity.id} className="flex justify-between rounded border border-slate-100 px-3 py-1.5">
                    <span>{item.opportunity.name}</span>
                    <span className="font-medium">{formatCurrency(item.opportunity.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-slate-600">Activity History</h4>
              <ul className="space-y-1 text-xs">
                {(detailQuery.data.activityAssociations ?? []).map((a) => (
                  <li key={a.activity.id} className="flex justify-between rounded border border-slate-100 px-3 py-1.5">
                    <span><Badge className="mr-1">{a.activity.type}</Badge>{a.activity.subject}</span>
                    <span className="text-slate-400">{formatDateTime(a.activity.occurredAt)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Company">
        {detailQuery.data ? (
          <div className="space-y-3">
            <Input placeholder="Industry" value={editIndustry} onChange={(e) => setEditIndustry(e.target.value)} />
            <Input type="number" placeholder="Employee Count" value={editEmployees} onChange={(e) => setEditEmployees(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
              <Button onClick={() => editMutation.mutate({ id: detailQuery.data.id, version: detailQuery.data.version })}>
                Save Company
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
