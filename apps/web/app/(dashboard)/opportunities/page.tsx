'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createOpportunitySchema } from '@clientsphere/validation';
import type { z } from 'zod';
import { Plus, Trash2, Users } from 'lucide-react';
import { apiGet, apiPost, apiDelete, extractApiError } from '@/lib/api-client';
import { formatCurrency, formatDate } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

type OppForm = z.infer<typeof createOpportunitySchema>;

interface OpportunityItem {
  id: string;
  name: string;
  amount: string | number | null;
  probability: number;
  status: string;
  expectedCloseDate: string | null;
  version: number;
  stage: { id: string; name: string; color: string };
  pipeline: { id: string; name: string; stages?: Array<{ id: string; name: string; probability: number }> };
  owner: { id: string; firstName: string; lastName: string };
  teamMembers: Array<{
    userId: string;
    teamRole: string;
    accessLevel: string;
    user: { id: string; firstName: string; lastName: string; email: string };
  }>;
  companies: Array<{ company: { id: string; name: string } }>;
  restrictedFields?: string[];
}

interface PipelineOption {
  id: string;
  name: string;
  stages: Array<{ id: string; name: string; probability: number }>;
}

interface OrgUserOption {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
}

export default function OpportunitiesPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [teamUserId, setTeamUserId] = useState('');
  const [teamRole, setTeamRole] = useState('CO_OWNER');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['opportunities'],
    queryFn: () => apiGet<OpportunityItem[]>('/opportunities', { limit: 50 }),
  });

  const pipelinesQuery = useQuery({
    queryKey: ['pipelines'],
    queryFn: async () => (await apiGet<PipelineOption[]>('/pipelines')).data,
  });

  const orgQuery = useQuery({
    queryKey: ['org-users'],
    queryFn: async () => (await apiGet<{ users: OrgUserOption[] }>('/organizations/current')).data,
  });

  const detailQuery = useQuery({
    queryKey: ['opportunity-detail', selectedId],
    enabled: !!selectedId,
    queryFn: async () => (await apiGet<OpportunityItem>(`/opportunities/${selectedId}`)).data,
  });

  const { register, handleSubmit, reset, watch, setValue } = useForm<OppForm>({
    resolver: zodResolver(createOpportunitySchema),
    defaultValues: { currency: 'USD', amount: 50000 },
  });

  const selectedPipelineId = watch('pipelineId');
  const activePipeline =
    (pipelinesQuery.data ?? []).find((p) => p.id === selectedPipelineId) ?? pipelinesQuery.data?.[0];

  const createMutation = useMutation({
    mutationFn: (payload: OppForm) => apiPost('/opportunities', payload),
    onSuccess: () => {
      pushToast('Opportunity created', 'success');
      reset();
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const addTeamMutation = useMutation({
    mutationFn: () =>
      apiPost(`/opportunities/${selectedId}/team`, {
        userId: teamUserId,
        teamRole,
        accessLevel: 'WRITE',
      }),
    onSuccess: () => {
      pushToast('Collaborator added to opportunity team', 'success');
      setTeamUserId('');
      void queryClient.invalidateQueries({ queryKey: ['opportunity-detail', selectedId] });
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const removeTeamMutation = useMutation({
    mutationFn: (userId: string) => apiDelete(`/opportunities/${selectedId}/team/${userId}`),
    onSuccess: () => {
      pushToast('Team member removed', 'success');
      void queryClient.invalidateQueries({ queryKey: ['opportunity-detail', selectedId] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const opportunities = data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Opportunities & Deal Collaboration</h1>
          <p className="text-sm text-slate-500">
            Track enterprise deals with multi-rep collaboration teams and stage probabilities.
          </p>
        </div>
        <Button
          onClick={() => {
            if (pipelinesQuery.data?.[0]) {
              setValue('pipelineId', pipelinesQuery.data[0].id);
              if (pipelinesQuery.data[0].stages[0]) {
                setValue('stageId', pipelinesQuery.data[0].stages[0].id);
              }
            }
            setCreateOpen(true);
          }}
        >
          <Plus className="h-4 w-4" /> New Opportunity
        </Button>
      </div>

      {isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : error ? (
        <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />
      ) : opportunities.length === 0 ? (
        <EmptyState title="No opportunities visible" description="Create an opportunity or ask a manager to add you to a deal team." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Deal Name</th>
                  <th className="px-4 py-3">Stage</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Probability</th>
                  <th className="px-4 py-3">Team</th>
                  <th className="px-4 py-3">Close Date</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {opportunities.map((opp) => (
                  <tr key={opp.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <button
                        className="font-medium text-blue-700 hover:underline text-left"
                        onClick={() => setSelectedId(opp.id)}
                      >
                        {opp.name}
                      </button>
                      <div className="text-xs text-slate-500">
                        {opp.companies.map((c) => c.company.name).join(', ') || 'No company'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={opp.status === 'WON' ? 'success' : opp.status === 'LOST' ? 'danger' : 'info'}>
                        {opp.stage.name}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 font-medium">{formatCurrency(opp.amount)}</td>
                    <td className="px-4 py-3">{opp.probability}%</td>
                    <td className="px-4 py-3">
                      <Badge>
                        <Users className="mr-1 h-3 w-3" /> {opp.teamMembers.length}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDate(opp.expectedCloseDate)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button size="sm" variant="outline" onClick={() => setSelectedId(opp.id)}>
                        Manage Team
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Opportunity">
        <form onSubmit={handleSubmit((v) => createMutation.mutate(v))} className="space-y-3">
          <Input placeholder="Opportunity Name" {...register('name')} />
          <div className="grid grid-cols-2 gap-3">
            <Input type="number" placeholder="Deal Amount ($)" {...register('amount')} />
            <Input type="date" {...register('expectedCloseDate')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Select {...register('pipelineId')}>
              {(pipelinesQuery.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
            <Select {...register('stageId')}>
              {(activePipeline?.stages ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.probability}%)</option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={createMutation.isPending}>Create Deal</Button>
          </div>
        </form>
      </Modal>

      <Modal open={!!selectedId} onClose={() => setSelectedId(null)} title="Opportunity & Collaboration Team">
        {detailQuery.isLoading || !detailQuery.data ? (
          <Skeleton className="h-44 w-full" />
        ) : (
          <div className="space-y-4">
            <div>
              <h3 className="text-lg font-semibold">{detailQuery.data.name}</h3>
              <p className="text-xs text-slate-500">
                Value: {formatCurrency(detailQuery.data.amount)} · Stage: {detailQuery.data.stage.name} ({detailQuery.data.probability}%)
              </p>
            </div>

            <div>
              <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600">
                Collaboration Team ({detailQuery.data.teamMembers.length})
              </h4>
              <ul className="space-y-2">
                {detailQuery.data.teamMembers.map((m) => (
                  <li key={m.userId} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm">
                    <div>
                      <span className="font-medium">{m.user.firstName} {m.user.lastName}</span>
                      <Badge className="ml-2">{m.teamRole}</Badge>
                      <Badge variant="info" className="ml-1">{m.accessLevel}</Badge>
                    </div>
                    {m.userId !== detailQuery.data.owner.id ? (
                      <button
                        onClick={() => removeTeamMutation.mutate(m.userId)}
                        className="text-slate-400 hover:text-red-600"
                        aria-label="Remove collaborator"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
              <p className="text-xs font-medium text-slate-700">Add Sales Rep / Manager to Deal Team</p>
              <div className="grid grid-cols-2 gap-2">
                <Select value={teamUserId} onChange={(e) => setTeamUserId(e.target.value)}>
                  <option value="">Select colleague...</option>
                  {(orgQuery.data?.users ?? []).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.firstName} {u.lastName}
                    </option>
                  ))}
                </Select>
                <Select value={teamRole} onChange={(e) => setTeamRole(e.target.value)}>
                  <option value="CO_OWNER">Co-Owner</option>
                  <option value="SALES_MANAGER">Sales Manager</option>
                  <option value="SOLUTIONS_ENGINEER">Solutions Engineer</option>
                  <option value="EXECUTIVE_SPONSOR">Executive Sponsor</option>
                </Select>
              </div>
              <Button size="sm" disabled={!teamUserId || addTeamMutation.isPending} onClick={() => addTeamMutation.mutate()}>
                Add to Opportunity Team
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
