'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { apiGet, apiPatch, apiPost, extractApiError } from '@/lib/api-client';
import { formatDate } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

interface TaskItem {
  id: string;
  title: string;
  priority: string;
  status: string;
  dueAt: string | null;
  assignee: { firstName: string; lastName: string };
}

export default function TasksPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState('HIGH');
  const [dueAt, setDueAt] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['tasks'],
    queryFn: () => apiGet<TaskItem[]>('/tasks', { limit: 50 }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiPost('/tasks', {
        title,
        priority,
        dueAt: dueAt ? new Date(dueAt).toISOString() : undefined,
      }),
    onSuccess: () => {
      pushToast('Task created', 'success');
      setTitle('');
      setDueAt('');
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => apiPatch(`/tasks/${id}`, { status }),
    onSuccess: () => {
      pushToast('Task updated', 'success');
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const tasks = data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Tasks & Follow-Ups</h1>
          <p className="text-sm text-slate-500">Assign action items, track SLA due dates, and complete follow-ups.</p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" /> New Task
        </Button>
      </div>

      {isLoading ? (
        <Skeleton className="h-56 w-full" />
      ) : error ? (
        <ErrorState message={extractApiError(error)} onRetry={() => void refetch()} />
      ) : tasks.length === 0 ? (
        <EmptyState title="No tasks scheduled" description="Create a task or configure an automation rule to auto-create follow-ups." />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Task</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Assignee</th>
                  <th className="px-4 py-3">Due</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tasks.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">{t.title}</td>
                    <td className="px-4 py-3">
                      <Badge variant={t.priority === 'URGENT' || t.priority === 'HIGH' ? 'danger' : 'default'}>
                        {t.priority}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">{t.assignee.firstName} {t.assignee.lastName}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDate(t.dueAt)}</td>
                    <td className="px-4 py-3">
                      <Select
                        className="h-8 w-36 text-xs"
                        value={t.status}
                        onChange={(e) => statusMutation.mutate({ id: t.id, status: e.target.value })}
                      >
                        <option value="TODO">To Do</option>
                        <option value="IN_PROGRESS">In Progress</option>
                        <option value="WAITING">Waiting</option>
                        <option value="COMPLETED">Completed</option>
                        <option value="CANCELLED">Cancelled</option>
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Create Task">
        <div className="space-y-3">
          <Input placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="grid grid-cols-2 gap-3">
            <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="LOW">Low</option>
              <option value="MEDIUM">Medium</option>
              <option value="HIGH">High</option>
              <option value="URGENT">Urgent</option>
            </Select>
            <Input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={!title || createMutation.isPending} onClick={() => createMutation.mutate()}>
              Create Task
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
