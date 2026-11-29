'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { apiGet, apiPost, extractApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

interface ActivityItem {
  id: string;
  type: string;
  subject: string;
  description: string | null;
  occurredAt: string;
  actor: { firstName: string; lastName: string };
}

export default function ActivitiesPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [typeFilter, setTypeFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<'CALL' | 'EMAIL' | 'MEETING' | 'NOTE'>('CALL');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['activities', typeFilter],
    queryFn: () => apiGet<ActivityItem[]>('/activities', { limit: 50, ...(typeFilter ? { type: typeFilter } : {}) }),
  });

  const createMutation = useMutation({
    mutationFn: () => apiPost('/activities', { type, subject, description }),
    onSuccess: () => {
      pushToast('Activity logged', 'success');
      setSubject('');
      setDescription('');
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['activities'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const activities = data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Activities Timeline</h1>
          <p className="text-sm text-slate-500">Unified audit of calls, emails, meetings, notes, and system transitions.</p>
        </div>
        <div className="flex gap-2">
          <Select className="w-40" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">All Types</option>
            <option value="CALL">Calls</option>
            <option value="EMAIL">Emails</option>
            <option value="MEETING">Meetings</option>
            <option value="NOTE">Notes</option>
            <option value="TASK">Tasks</option>
          </Select>
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" /> Log Activity
          </Button>
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-60 w-full" />
      ) : error ? (
        <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />
      ) : activities.length === 0 ? (
        <EmptyState title="No activities logged yet" description="Log a call, meeting, or note to build customer history." />
      ) : (
        <div className="space-y-3">
          {activities.map((a) => (
            <Card key={a.id} className="p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="info">{a.type}</Badge>
                  <span className="font-semibold text-slate-900">{a.subject}</span>
                </div>
                <span className="text-xs text-slate-500">{formatDateTime(a.occurredAt)}</span>
              </div>
              {a.description ? <p className="mt-2 text-sm text-slate-600">{a.description}</p> : null}
              <p className="mt-2 text-xs text-slate-400">
                Logged by {a.actor.firstName} {a.actor.lastName}
              </p>
            </Card>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Log CRM Activity">
        <div className="space-y-3">
          <Select value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="CALL">Call</option>
            <option value="EMAIL">Email</option>
            <option value="MEETING">Meeting</option>
            <option value="NOTE">Note</option>
          </Select>
          <Input placeholder="Activity subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
          <textarea
            className="w-full rounded-md border border-slate-300 p-2.5 text-sm"
            rows={4}
            placeholder="Call notes or outcome summary..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={!subject || createMutation.isPending} onClick={() => createMutation.mutate()}>
              Save Activity
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
