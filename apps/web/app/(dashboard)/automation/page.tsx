'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, Plus, RefreshCw } from 'lucide-react';
import { apiGet, apiPost, extractApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

interface RuleItem {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  delaySeconds: number;
  maxDepth: number;
  triggers: Array<{ eventType: string }>;
  actions: Array<{ actionType: string; config: Record<string, unknown> }>;
}

interface ExecutionItem {
  id: string;
  eventType: string;
  entityType: string;
  entityId: string;
  status: string;
  depth: number;
  attemptCount: number;
  errorMessage: string | null;
  createdAt: string;
  rule: { id: string; name: string };
  logs: Array<{ id: string; level: string; step: string; message: string }>;
}

export default function AutomationPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [expandedExecId, setExpandedExecId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState('LEAD_CREATED');
  const [condField, setCondField] = useState('score');
  const [condOp, setCondOp] = useState('gte');
  const [condValue, setCondValue] = useState('75');
  const [actionType, setActionType] = useState('CREATE_TASK');
  const [actionTitle, setActionTitle] = useState('Follow up with hot lead');
  const [delaySeconds, setDelaySeconds] = useState(0);

  const rulesQuery = useQuery({
    queryKey: ['automation-rules'],
    queryFn: async () => (await apiGet<RuleItem[]>('/automation/rules')).data,
  });

  const execQuery = useQuery({
    queryKey: ['automation-executions'],
    queryFn: async () => (await apiGet<ExecutionItem[]>('/automation/executions')).data,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiPost('/automation/rules', {
        name,
        delaySeconds: Number(delaySeconds),
        triggers: [{ eventType: trigger }],
        conditions: [
          {
            field: condField,
            operator: condOp,
            value: Number.isNaN(Number(condValue)) ? condValue : Number(condValue),
            logicalGroup: 'AND',
          },
        ],
        actions: [{ actionType, position: 0, config: { title: actionTitle, priority: 'HIGH', dueInHours: 4 } }],
      }),
    onSuccess: () => {
      pushToast('Automation rule created', 'success');
      setName('');
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['automation-rules'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const toggleMutation = useMutation({
    mutationFn: (id: string) => apiPost(`/automation/rules/${id}/toggle`),
    onSuccess: () => {
      pushToast('Rule status updated', 'success');
      void queryClient.invalidateQueries({ queryKey: ['automation-rules'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const retryMutation = useMutation({
    mutationFn: (id: string) => apiPost(`/automation/executions/${id}/retry`),
    onSuccess: () => {
      pushToast('Execution retried', 'success');
      void queryClient.invalidateQueries({ queryKey: ['automation-executions'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Workflow Automation Engine</h1>
          <p className="text-sm text-slate-500">
            Configure event-driven triggers, conditions, delayed actions, loop guards, and retry recovery.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" /> New Automation Rule
        </Button>
      </div>

      {rulesQuery.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : rulesQuery.error ? (
        <ErrorState message={extractApiError(rulesQuery.error)} />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(rulesQuery.data ?? []).map((rule) => (
            <Card key={rule.id}>
              <CardHeader className="flex-row items-center justify-between">
                <div>
                  <CardTitle>{rule.name}</CardTitle>
                  <p className="text-xs text-slate-500">
                    Trigger: {rule.triggers.map((t) => t.eventType).join(', ')} · Max Depth: {rule.maxDepth}
                  </p>
                </div>
                <Badge variant={rule.isActive ? 'success' : 'default'}>{rule.isActive ? 'Active' : 'Paused'}</Badge>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <p className="text-slate-600">{rule.description || 'Event-driven CRM rule'}</p>
                <div className="flex flex-wrap gap-1.5">
                  {rule.actions.map((a, i) => (
                    <Badge key={i} variant="info">{a.actionType}</Badge>
                  ))}
                  {rule.delaySeconds > 0 ? <Badge variant="warning">Delay {rule.delaySeconds}s</Badge> : null}
                </div>
                <Button size="sm" variant="outline" onClick={() => toggleMutation.mutate(rule.id)}>
                  <Play className="h-3.5 w-3.5" /> {rule.isActive ? 'Pause Rule' : 'Activate Rule'}
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Execution History & Step Logs</CardTitle>
        </CardHeader>
        <CardContent>
          {execQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (execQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No workflow executions recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {(execQuery.data ?? []).map((ex) => (
                <div key={ex.id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold">{ex.rule.name}</span>
                      <span className="ml-2 text-xs text-slate-500">
                        {ex.eventType} ({ex.entityType}:{ex.entityId.slice(0, 8)}) · Depth {ex.depth} · Attempt {ex.attemptCount}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={ex.status === 'COMPLETED' ? 'success' : ex.status === 'FAILED' ? 'danger' : 'warning'}>
                        {ex.status}
                      </Badge>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setExpandedExecId(expandedExecId === ex.id ? null : ex.id)}
                      >
                        {expandedExecId === ex.id ? 'Hide Logs' : `Logs (${ex.logs.length})`}
                      </Button>
                      {(ex.status === 'FAILED' || ex.status === 'PENDING') ? (
                        <Button size="sm" variant="outline" onClick={() => retryMutation.mutate(ex.id)}>
                          <RefreshCw className="h-3.5 w-3.5" /> Retry
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">{formatDateTime(ex.createdAt)}</p>
                  {ex.errorMessage ? <p className="mt-1 text-xs text-red-600">{ex.errorMessage}</p> : null}
                  {expandedExecId === ex.id ? (
                    <ul className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs">
                      {ex.logs.map((l) => (
                        <li key={l.id} className="flex gap-2">
                          <Badge>{l.step}</Badge>
                          <span className="text-slate-600">{l.message}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Create Workflow Automation Rule">
        <div className="space-y-3">
          <Input placeholder="Rule name" value={name} onChange={(e) => setName(e.target.value)} />
          <Select value={trigger} onChange={(e) => setTrigger(e.target.value)}>
            <option value="LEAD_CREATED">Lead Created</option>
            <option value="LEAD_STATUS_CHANGED">Lead Status Changed</option>
            <option value="LEAD_ASSIGNED">Lead Assigned</option>
            <option value="OPPORTUNITY_CREATED">Opportunity Created</option>
            <option value="OPPORTUNITY_STAGE_CHANGED">Opportunity Stage Changed</option>
            <option value="IMPORT_COMPLETED">Import Completed</option>
          </Select>
          <div className="grid grid-cols-3 gap-2">
            <Input placeholder="Field (score)" value={condField} onChange={(e) => setCondField(e.target.value)} />
            <Select value={condOp} onChange={(e) => setCondOp(e.target.value)}>
              <option value="gte">&gt;=</option>
              <option value="eq">=</option>
              <option value="contains">contains</option>
            </Select>
            <Input placeholder="Value" value={condValue} onChange={(e) => setCondValue(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Select value={actionType} onChange={(e) => setActionType(e.target.value)}>
              <option value="CREATE_TASK">Create Task</option>
              <option value="NOTIFY_USER">Notify User</option>
              <option value="SEND_SANDBOX_EMAIL">Send Sandbox Email</option>
              <option value="SCHEDULE_FOLLOW_UP">Schedule Follow-Up</option>
            </Select>
            <Input type="number" placeholder="Delay (seconds)" value={delaySeconds} onChange={(e) => setDelaySeconds(Number(e.target.value))} />
          </div>
          <Input placeholder="Action task/notification title" value={actionTitle} onChange={(e) => setActionTitle(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={!name || createMutation.isPending} onClick={() => createMutation.mutate()}>Save Rule</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
