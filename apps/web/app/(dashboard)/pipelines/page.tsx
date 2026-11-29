'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Sliders } from 'lucide-react';
import { apiGet, apiPatch, apiPost, extractApiError } from '@/lib/api-client';
import { formatCurrency } from '@/lib/utils';
import { useAuth, useToast } from '@/providers/app-providers';
import { Badge, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

interface StageItem {
  id: string;
  name: string;
  position: number;
  probability: number;
  color: string;
}

interface PipelineItem {
  id: string;
  name: string;
  stages: StageItem[];
}

interface OppItem {
  id: string;
  name: string;
  amount: string | number | null;
  probability: number;
  pipelineId: string;
  stageId: string;
  version: number;
  owner: { firstName: string; lastName: string };
}

export default function PipelinesPage() {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const { pushToast } = useToast();
  const [draggingOppId, setDraggingOppId] = useState<string | null>(null);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editStage, setEditStage] = useState<StageItem | null>(null);
  const [newPipelineName, setNewPipelineName] = useState('');
  const [stageProb, setStageProb] = useState(50);

  const pipelinesQuery = useQuery({
    queryKey: ['pipelines'],
    queryFn: async () => (await apiGet<PipelineItem[]>('/pipelines')).data,
  });

  const oppsQuery = useQuery({
    queryKey: ['opportunities-kanban'],
    queryFn: async () => (await apiGet<OppItem[]>('/opportunities', { limit: 100 })).data,
  });

  const moveStageMutation = useMutation({
    mutationFn: ({ oppId, stageId, version }: { oppId: string; stageId: string; version: number }) =>
      apiPost(`/opportunities/${oppId}/stage`, { stageId, version }),
    onSuccess: () => {
      pushToast('Opportunity moved to new stage', 'success');
      void queryClient.invalidateQueries({ queryKey: ['opportunities-kanban'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const createPipelineMutation = useMutation({
    mutationFn: () =>
      apiPost('/pipelines', {
        name: newPipelineName,
        isDefault: false,
        stages: [
          { name: 'Qualified', position: 1, probability: 20, isWon: false, isLost: false },
          { name: 'Evaluation', position: 2, probability: 55, isWon: false, isLost: false },
          { name: 'Closed Won', position: 3, probability: 100, isWon: true, isLost: false, color: '#10b981' },
          { name: 'Closed Lost', position: 4, probability: 0, isWon: false, isLost: true, color: '#ef4444' },
        ],
      }),
    onSuccess: () => {
      pushToast('Custom pipeline created', 'success');
      setNewPipelineName('');
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['pipelines'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const updateStageMutation = useMutation({
    mutationFn: () =>
      apiPatch(`/pipelines/${pipeline!.id}/stages/${editStage!.id}`, { probability: Number(stageProb) }),
    onSuccess: () => {
      pushToast('Stage probability updated', 'success');
      setEditStage(null);
      void queryClient.invalidateQueries({ queryKey: ['pipelines'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  if (pipelinesQuery.isLoading || oppsQuery.isLoading) return <Skeleton className="h-96 w-full" />;
  if (pipelinesQuery.error || oppsQuery.error) {
    return <ErrorState message={extractApiError(pipelinesQuery.error || oppsQuery.error)} />;
  }

  const pipelines = pipelinesQuery.data ?? [];
  const pipeline = pipelines.find((p) => p.id === selectedPipelineId) ?? pipelines[0];
  if (!pipeline) return <ErrorState message="No active pipeline configured." />;

  const opps = (oppsQuery.data ?? []).filter((o) => o.pipelineId === pipeline.id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{pipeline.name} – Kanban Board</h1>
          <p className="text-sm text-slate-500">
            Drag deals across stages, configure stage probabilities, or switch pipelines.
          </p>
        </div>
        <div className="flex gap-2">
          <Select className="w-56" value={pipeline.id} onChange={(e) => setSelectedPipelineId(e.target.value)}>
            {pipelines.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </Select>
          {hasPermission('pipelines:manage') ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New Pipeline
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex gap-4 overflow-x-auto pb-4">
        {pipeline.stages.map((stage) => {
          const stageOpps = opps.filter((o) => o.stageId === stage.id);
          const stageSum = stageOpps.reduce((s, o) => s + Number(o.amount ?? 0), 0);

          return (
            <div
              key={stage.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (!draggingOppId) return;
                const found = opps.find((o) => o.id === draggingOppId);
                if (found && found.stageId !== stage.id) {
                  moveStageMutation.mutate({ oppId: found.id, stageId: stage.id, version: found.version });
                }
                setDraggingOppId(null);
              }}
              className="flex w-72 shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-100/70 p-3"
            >
              <div className="mb-3 flex items-center justify-between border-b border-slate-200 pb-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{stage.name}</h3>
                  <p className="text-xs text-slate-500">
                    {stage.probability}% prob · {formatCurrency(stageSum)}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Badge>{stageOpps.length}</Badge>
                  {hasPermission('pipelines:manage') ? (
                    <button
                      onClick={() => {
                        setEditStage(stage);
                        setStageProb(stage.probability);
                      }}
                      className="rounded p-1 text-slate-500 hover:bg-slate-200"
                      title="Configure stage probability"
                      aria-label={`Configure ${stage.name}`}
                    >
                      <Sliders className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="space-y-2.5">
                {stageOpps.map((opp) => (
                  <Card
                    key={opp.id}
                    draggable
                    onDragStart={() => setDraggingOppId(opp.id)}
                    className="cursor-grab p-3 hover:border-blue-400 active:cursor-grabbing"
                  >
                    <p className="text-sm font-semibold text-slate-900">{opp.name}</p>
                    <p className="mt-1 text-xs font-medium text-blue-700">{formatCurrency(opp.amount)}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Owner: {opp.owner.firstName} {opp.owner.lastName}
                    </p>
                    <Select
                      aria-label={`Move ${opp.name} stage`}
                      className="mt-2 h-7 text-xs"
                      value={opp.stageId}
                      onChange={(e) =>
                        moveStageMutation.mutate({
                          oppId: opp.id,
                          stageId: e.target.value,
                          version: opp.version,
                        })
                      }
                    >
                      {pipeline.stages.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.probability}%)
                        </option>
                      ))}
                    </Select>
                  </Card>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Custom Pipeline">
        <div className="space-y-3">
          <Input placeholder="Pipeline Name (e.g. Mid-Market Velocity)" value={newPipelineName} onChange={(e) => setNewPipelineName(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button disabled={!newPipelineName || createPipelineMutation.isPending} onClick={() => createPipelineMutation.mutate()}>
              Create Pipeline
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!editStage} onClose={() => setEditStage(null)} title={`Configure Stage: ${editStage?.name ?? ''}`}>
        <div className="space-y-3">
          <label className="block text-xs font-medium">Stage Probability (%)</label>
          <Input type="number" min={0} max={100} value={stageProb} onChange={(e) => setStageProb(Number(e.target.value))} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditStage(null)}>Cancel</Button>
            <Button onClick={() => updateStageMutation.mutate()}>Save Probability</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
