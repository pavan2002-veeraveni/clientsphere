'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createLeadSchema } from '@clientsphere/validation';
import type { z } from 'zod';
import { ArrowRightLeft, Pencil, Plus, Search, Sparkles } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost, extractApiError } from '@/lib/api-client';
import { formatDate, formatDateTime } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

type LeadForm = z.infer<typeof createLeadSchema>;

interface LeadItem {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  jobTitle: string | null;
  industry: string | null;
  source: string;
  status: string;
  score: number;
  scoreCategory: string | null;
  version: number;
  createdAt: string;
  ownerId?: string;
  owner?: { id: string; firstName: string; lastName: string };
  leadScores?: Array<{
    score: number;
    category: string;
    explanation: string;
    factors: Array<{ factor: string; points: number; reason: string }>;
  }>;
  activityAssociations?: Array<{
    activity: { id: string; type: string; subject: string; occurredAt: string; actor?: { firstName: string; lastName: string } };
  }>;
}

interface OrgUserOption {
  id: string;
  firstName: string;
  lastName: string;
}

export default function LeadsPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState('NEW');
  const [editTitle, setEditTitle] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [assignOwnerId, setAssignOwnerId] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['leads', page, search, statusFilter],
    queryFn: () =>
      apiGet<LeadItem[]>('/leads', {
        page,
        limit: 15,
        ...(search ? { search } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      }),
  });

  const orgUsersQuery = useQuery({
    queryKey: ['org-users-short'],
    queryFn: async () => (await apiGet<{ users: OrgUserOption[] }>('/organizations/current')).data.users,
  });

  const detailQuery = useQuery({
    queryKey: ['lead-detail', selectedLeadId],
    enabled: !!selectedLeadId,
    queryFn: async () => (await apiGet<LeadItem>(`/leads/${selectedLeadId}`)).data,
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<LeadForm>({
    resolver: zodResolver(createLeadSchema),
    defaultValues: { source: 'MANUAL' },
  });

  const createMutation = useMutation({
    mutationFn: (payload: LeadForm) => apiPost('/leads', payload),
    onSuccess: () => {
      pushToast('Lead created and scored', 'success');
      reset();
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const updateMutation = useMutation({
    mutationFn: (d: { id: string; version: number }) =>
      apiPatch(`/leads/${d.id}`, {
        status: editStatus,
        jobTitle: editTitle || undefined,
        companyName: editCompany || undefined,
        version: d.version,
      }),
    onSuccess: () => {
      pushToast('Lead updated', 'success');
      setEditOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
      void queryClient.invalidateQueries({ queryKey: ['lead-detail', selectedLeadId] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const assignMutation = useMutation({
    mutationFn: (d: { id: string; ownerId: string }) => apiPost(`/leads/${d.id}/assign`, { ownerId: d.ownerId }),
    onSuccess: () => {
      pushToast('Lead owner reassigned', 'success');
      setAssignOwnerId('');
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
      void queryClient.invalidateQueries({ queryKey: ['lead-detail', selectedLeadId] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const convertMutation = useMutation({
    mutationFn: (id: string) => apiPost(`/leads/${id}/convert`, { createOpportunity: true }),
    onSuccess: () => {
      pushToast('Lead converted to Contact, Company & Opportunity', 'success');
      setSelectedLeadId(null);
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiDelete(`/leads/${id}`),
    onSuccess: () => {
      pushToast('Lead archived', 'success');
      setSelectedLeadId(null);
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const leads = data?.data ?? [];
  const meta = data?.meta;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Leads</h1>
          <p className="text-sm text-slate-500">Capture, score, assign, qualify, and convert inbound & outbound prospects.</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New Lead
        </Button>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-center gap-3 pt-5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              className="pl-9"
              placeholder="Search name, email, or company..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Select
            className="w-48"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All Statuses</option>
            <option value="NEW">New</option>
            <option value="CONTACTED">Contacted</option>
            <option value="QUALIFIED">Qualified</option>
            <option value="CONVERTED">Converted</option>
            <option value="LOST">Lost</option>
          </Select>
        </CardContent>
      </Card>

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />
      ) : leads.length === 0 ? (
        <EmptyState
          title="No leads match your filters"
          description="Create a lead manually or upload a CSV batch to start building pipeline."
          action={<Button onClick={() => setCreateOpen(true)}>Create Lead</Button>}
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Lead</th>
                  <th className="px-4 py-3">Company & Title</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Owner</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <button
                        className="font-medium text-blue-700 hover:underline text-left"
                        onClick={() => setSelectedLeadId(lead.id)}
                      >
                        {lead.firstName} {lead.lastName}
                      </button>
                      <div className="text-xs text-slate-500">{lead.email || '—'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{lead.companyName || '—'}</div>
                      <div className="text-xs text-slate-500">{lead.jobTitle || '—'}</div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={lead.status === 'CONVERTED' ? 'success' : lead.status === 'QUALIFIED' ? 'info' : 'default'}>
                        {lead.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={lead.score >= 75 ? 'success' : lead.score >= 45 ? 'warning' : 'default'}>
                        {lead.score} ({lead.scoreCategory || 'COLD'})
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {lead.owner ? `${lead.owner.firstName} ${lead.owner.lastName}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDate(lead.createdAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => setSelectedLeadId(lead.id)}>
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {meta ? (
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
              <span>
                Page {meta.page} of {meta.totalPages} ({meta.total} total)
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button size="sm" variant="outline" disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create New Lead">
        <form onSubmit={handleSubmit((v) => createMutation.mutate(v))} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">First Name</label>
              <Input {...register('firstName')} />
              {errors.firstName ? <p className="text-xs text-red-600">{errors.firstName.message}</p> : null}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Last Name</label>
              <Input {...register('lastName')} />
              {errors.lastName ? <p className="text-xs text-red-600">{errors.lastName.message}</p> : null}
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">Email</label>
            <Input type="email" {...register('email')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Company</label>
              <Input {...register('companyName')} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Job Title</label>
              <Input {...register('jobTitle')} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Industry</label>
              <Input placeholder="SaaS, FinTech..." {...register('industry')} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Source</label>
              <Select {...register('source')}>
                <option value="MANUAL">Manual</option>
                <option value="DEMO_REQUEST">Demo Request</option>
                <option value="WEBINAR">Webinar</option>
                <option value="WEBSITE_FORM">Website Form</option>
                <option value="EXECUTIVE_REFERRAL">Executive Referral</option>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={isSubmitting || createMutation.isPending}>
              {createMutation.isPending ? 'Saving...' : 'Save & Score Lead'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!selectedLeadId} onClose={() => setSelectedLeadId(null)} title="Lead Profile, Scoring & Activity">
        {detailQuery.isLoading || !detailQuery.data ? (
          <Skeleton className="h-44 w-full" />
        ) : (
          <div className="space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-semibold">
                  {detailQuery.data.firstName} {detailQuery.data.lastName}
                </h3>
                <p className="text-xs text-slate-500">
                  {detailQuery.data.jobTitle || 'No title'} · {detailQuery.data.companyName || 'No company'}
                </p>
                <p className="text-xs text-slate-500">{detailQuery.data.email || 'No email'}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditStatus(detailQuery.data.status);
                    setEditTitle(detailQuery.data.jobTitle || '');
                    setEditCompany(detailQuery.data.companyName || '');
                    setEditOpen(true);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
                <Badge variant={detailQuery.data.score >= 75 ? 'success' : 'info'}>
                  <Sparkles className="mr-1 h-3 w-3" /> {detailQuery.data.score}/100
                </Badge>
              </div>
            </div>

            {detailQuery.data.leadScores?.[0] ? (
              <Card className="bg-slate-50">
                <CardHeader className="py-2.5">
                  <CardTitle className="text-xs uppercase text-slate-600">Explainable Score Factors</CardTitle>
                </CardHeader>
                <CardContent className="space-y-1.5 py-2.5 text-xs">
                  <p className="text-slate-700">{detailQuery.data.leadScores[0].explanation}</p>
                  {detailQuery.data.leadScores[0].factors.map((f, idx) => (
                    <div key={idx} className="flex justify-between">
                      <span>{f.reason}</span>
                      <span className="font-semibold text-emerald-700">+{f.points}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            ) : null}

            <div className="rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
              <p className="font-semibold text-slate-700">Reassign Lead Owner</p>
              <div className="flex gap-2">
                <Select value={assignOwnerId} onChange={(e) => setAssignOwnerId(e.target.value)}>
                  <option value="">Select owner...</option>
                  {(orgUsersQuery.data ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.firstName} {u.lastName}
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  disabled={!assignOwnerId || assignMutation.isPending}
                  onClick={() => assignMutation.mutate({ id: detailQuery.data.id, ownerId: assignOwnerId })}
                >
                  Assign
                </Button>
              </div>
            </div>

            <div>
              <h4 className="mb-1.5 text-xs font-semibold uppercase text-slate-500">Activity Timeline</h4>
              {(detailQuery.data.activityAssociations ?? []).length === 0 ? (
                <p className="text-xs text-slate-400">No activities recorded yet.</p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {(detailQuery.data.activityAssociations ?? []).map((a) => (
                    <li key={a.activity.id} className="flex justify-between rounded border border-slate-100 px-2.5 py-1.5">
                      <span><Badge className="mr-1">{a.activity.type}</Badge>{a.activity.subject}</span>
                      <span className="text-slate-400">{formatDateTime(a.activity.occurredAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button
                variant="danger"
                size="sm"
                onClick={() => deleteMutation.mutate(detailQuery.data.id)}
                disabled={deleteMutation.isPending}
              >
                Archive Lead
              </Button>
              {detailQuery.data.status !== 'CONVERTED' ? (
                <Button
                  size="sm"
                  onClick={() => convertMutation.mutate(detailQuery.data.id)}
                  disabled={convertMutation.isPending}
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  {convertMutation.isPending ? 'Converting...' : 'Convert to Contact & Opportunity'}
                </Button>
              ) : (
                <Badge variant="success">Converted</Badge>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Lead">
        {detailQuery.data ? (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium">Status</label>
              <Select value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
                <option value="NEW">New</option>
                <option value="CONTACTED">Contacted</option>
                <option value="QUALIFIED">Qualified</option>
                <option value="UNQUALIFIED">Unqualified</option>
                <option value="LOST">Lost</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Company</label>
              <Input value={editCompany} onChange={(e) => setEditCompany(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Job Title</label>
              <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
              <Button
                disabled={updateMutation.isPending}
                onClick={() => updateMutation.mutate({ id: detailQuery.data.id, version: detailQuery.data.version })}
              >
                Save Changes
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
