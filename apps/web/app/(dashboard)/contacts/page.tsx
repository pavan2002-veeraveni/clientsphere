'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createContactSchema } from '@clientsphere/validation';
import type { z } from 'zod';
import { Building2, Link2, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost, extractApiError } from '@/lib/api-client';
import { useToast } from '@/providers/app-providers';
import { Badge, Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

type ContactForm = z.infer<typeof createContactSchema>;

interface ContactItem {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  companies: Array<{
    id: string;
    role: string | null;
    title: string | null;
    isPrimary: boolean;
    company: { id: string; name: string; domain: string | null };
  }>;
  opportunities?: Array<{
    opportunity: { id: string; name: string; amount: string | number; stage: { name: string } };
  }>;
}

interface CompanyOption {
  id: string;
  name: string;
}

export default function ContactsPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [linkCompanyId, setLinkCompanyId] = useState('');
  const [linkRole, setLinkRole] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['contacts', search],
    queryFn: () => apiGet<ContactItem[]>('/contacts', { limit: 50, ...(search ? { search } : {}) }),
  });

  const companiesQuery = useQuery({
    queryKey: ['companies-options'],
    queryFn: async () => (await apiGet<CompanyOption[]>('/companies', { limit: 100 })).data,
  });

  const detailQuery = useQuery({
    queryKey: ['contact-detail', selectedId],
    enabled: !!selectedId,
    queryFn: async () => (await apiGet<ContactItem>(`/contacts/${selectedId}`)).data,
  });

  const { register, handleSubmit, reset, formState: { errors } } = useForm<ContactForm>({
    resolver: zodResolver(createContactSchema),
  });

  const createMutation = useMutation({
    mutationFn: (payload: ContactForm) => apiPost('/contacts', payload),
    onSuccess: () => {
      pushToast('Contact created', 'success');
      reset();
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const linkCompanyMutation = useMutation({
    mutationFn: () =>
      apiPost(`/contacts/${selectedId}/companies`, {
        companyId: linkCompanyId,
        role: linkRole || undefined,
      }),
    onSuccess: () => {
      pushToast('Company associated with contact (M2M)', 'success');
      setLinkCompanyId('');
      setLinkRole('');
      void queryClient.invalidateQueries({ queryKey: ['contact-detail', selectedId] });
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const unlinkCompanyMutation = useMutation({
    mutationFn: (companyId: string) => apiDelete(`/contacts/${selectedId}/companies/${companyId}`),
    onSuccess: () => {
      pushToast('Company unlinked', 'success');
      void queryClient.invalidateQueries({ queryKey: ['contact-detail', selectedId] });
      void queryClient.invalidateQueries({ queryKey: ['contacts'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const contacts = data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Contacts & Multi-Company Graph</h1>
          <p className="text-sm text-slate-500">
            Manage stakeholder contacts affiliated across multiple enterprise companies.
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" /> New Contact
        </Button>
      </div>

      <Card>
        <CardContent className="pt-5">
          <Input
            placeholder="Search contacts by name, email, or title..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </CardContent>
      </Card>

      {isLoading ? (
        <Skeleton className="h-56 w-full" />
      ) : error ? (
        <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />
      ) : contacts.length === 0 ? (
        <EmptyState title="No contacts found" description="Create a contact or convert a qualified lead." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Associated Companies (M2M)</th>
                  <th className="px-4 py-3 text-right">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {contacts.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <button
                        className="font-medium text-blue-700 hover:underline"
                        onClick={() => setSelectedId(c.id)}
                      >
                        {c.firstName} {c.lastName}
                      </button>
                      <div className="text-xs text-slate-500">{c.email || '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{c.jobTitle || '—'}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {c.companies.length === 0 ? (
                          <span className="text-xs text-slate-400">No companies linked</span>
                        ) : (
                          c.companies.map((cc) => (
                            <Badge key={cc.id} variant={cc.isPrimary ? 'info' : 'default'}>
                              <Building2 className="mr-1 h-3 w-3" />
                              {cc.company.name}
                              {cc.role ? ` (${cc.role})` : ''}
                            </Badge>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => setSelectedId(c.id)}>
                        Relationships
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Contact">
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
            </div>
          </div>
          <Input type="email" placeholder="Email" {...register('email')} />
          <Input placeholder="Job Title" {...register('jobTitle')} />
          <Input placeholder="Phone" {...register('phone')} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={createMutation.isPending}>Save Contact</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!selectedId} onClose={() => setSelectedId(null)} title="Contact Profile & Companies">
        {detailQuery.isLoading || !detailQuery.data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div className="space-y-4">
            <div>
              <h3 className="text-lg font-semibold">
                {detailQuery.data.firstName} {detailQuery.data.lastName}
              </h3>
              <p className="text-xs text-slate-500">
                {detailQuery.data.jobTitle || '—'} · {detailQuery.data.email || '—'}
              </p>
            </div>

            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
                Affiliated Companies ({detailQuery.data.companies.length})
              </h4>
              <ul className="space-y-2">
                {detailQuery.data.companies.map((cc) => (
                  <li
                    key={cc.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  >
                    <div>
                      <span className="font-medium">{cc.company.name}</span>
                      {cc.role ? <span className="ml-2 text-xs text-slate-500">Role: {cc.role}</span> : null}
                      {cc.isPrimary ? <Badge variant="info" className="ml-2">Primary</Badge> : null}
                    </div>
                    <button
                      onClick={() => unlinkCompanyMutation.mutate(cc.company.id)}
                      className="text-slate-400 hover:text-red-600"
                      aria-label={`Remove ${cc.company.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <p className="text-xs font-medium text-slate-700">Associate Additional Company</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Select value={linkCompanyId} onChange={(e) => setLinkCompanyId(e.target.value)}>
                  <option value="">Select company...</option>
                  {(companiesQuery.data ?? []).map((co) => (
                    <option key={co.id} value={co.id}>{co.name}</option>
                  ))}
                </Select>
                <Input
                  placeholder="Role (e.g. Board Advisor)"
                  value={linkRole}
                  onChange={(e) => setLinkRole(e.target.value)}
                />
              </div>
              <Button
                size="sm"
                disabled={!linkCompanyId || linkCompanyMutation.isPending}
                onClick={() => linkCompanyMutation.mutate()}
              >
                <Link2 className="h-3.5 w-3.5" /> Link Company
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
