'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, extractApiError } from '@/lib/api-client';
import { formatCurrency } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card } from '@/components/ui/card';
import { ErrorState, Select, Skeleton } from '@/components/ui/input';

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
  const { pushToast } = useToast();
  const [draggingOppId, setDraggingOppId] = useState<string | null>(null);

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

  if (pipelinesQuery.isLoading || oppsQuery.isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }

  if (pipelinesQuery.error || oppsQuery.error) {
    return <ErrorState message={extractApiError(pipelinesQuery.error || oppsQuery.error)} />;
  }

  const pipeline = pipelinesQuery.data?.[0];
  if (!pipeline) {
    return <ErrorState message="No active pipeline configured for this organization." />;
  }

  const opps = (oppsQuery.data ?? []).filter((o) => o.pipelineId === pipeline.id);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{pipeline.name} – Kanban Board</h1>
        <p className="text-sm text-slate-500">
          Drag deals across stages or use the stage selector to update weighted pipeline probabilities.
        </p>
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
                <Badge>{stageOpps.length}</Badge>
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
    </div>
  );
}
