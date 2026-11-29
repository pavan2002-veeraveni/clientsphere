'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, GitMerge, ScanSearch, Upload, XCircle } from 'lucide-react';
import { apiGet, apiPost, extractApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Modal, Select, Skeleton } from '@/components/ui/input';

interface PreviewResponse {
  headers: string[];
  suggested_mapping: Record<string, string>;
  total_rows: number;
  normalized_preview: Array<Record<string, unknown>>;
}

interface ImportJobItem {
  id: string;
  fileName: string;
  status: string;
  totalRows: number;
  successCount: number;
  duplicateCount: number;
  errorCount: number;
  createdAt: string;
  errors?: Array<{ id: string; rowNumber: number; fieldName: string | null; errorCode: string; message: string }>;
}

interface DuplicateCandidateItem {
  id: string;
  entityType: string;
  sourceRecordId: string;
  targetRecordId: string;
  confidenceScore: number;
  matchReasons: Array<{ detail: string }>;
}

const TARGET_FIELDS = [
  'first_name',
  'last_name',
  'email',
  'phone',
  'company_name',
  'job_title',
  'industry',
  'company_size',
  'source',
];

const SAMPLE_CSV = `First Name,Last Name,E-Mail,Phone Number,Company,Title
Maya,Lin,maya.lin@quantumsync.example.com,415-555-0133,QuantumSync Corp,VP Engineering
Jordan,Ellis,jordan.ellis@helioscloud.example.com,415-555-0101,Helios Cloud Corp,CIO`;

export default function ImportsPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [fileName, setFileName] = useState('enterprise_leads.csv');
  const [csvContent, setCsvContent] = useState(SAMPLE_CSV);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [reportJobId, setReportJobId] = useState<string | null>(null);

  const jobsQuery = useQuery({
    queryKey: ['import-jobs'],
    queryFn: async () => (await apiGet<ImportJobItem[]>('/imports')).data,
  });

  const jobDetailQuery = useQuery({
    queryKey: ['import-job-detail', reportJobId],
    enabled: !!reportJobId,
    queryFn: async () => (await apiGet<ImportJobItem>(`/imports/${reportJobId}`)).data,
  });

  const dupsQuery = useQuery({
    queryKey: ['duplicate-candidates'],
    queryFn: async () => (await apiGet<DuplicateCandidateItem[]>('/deduplication/candidates')).data,
  });

  const previewMutation = useMutation({
    mutationFn: () => apiPost<PreviewResponse>('/imports/preview', { csvContent, sampleSize: 10 }),
    onSuccess: (res) => {
      setPreview(res.data);
      setMapping(res.data.suggested_mapping);
      pushToast(`Preview ready: ${res.data.total_rows} rows detected`, 'success');
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const startImportMutation = useMutation({
    mutationFn: () => apiPost('/imports', { fileName, csvContent, columnMapping: mapping }),
    onSuccess: () => {
      pushToast('CSV import processed', 'success');
      setPreview(null);
      void queryClient.invalidateQueries({ queryKey: ['import-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['duplicate-candidates'] });
      void queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const scanDuplicatesMutation = useMutation({
    mutationFn: () => apiPost<{ candidates_found: number }>('/deduplication/scan', { entityType: 'LEAD', minConfidence: 0.6 }),
    onSuccess: (res) => {
      pushToast(`Duplicate scan completed (${res.data.candidates_found} candidates found)`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['duplicate-candidates'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const mergeMutation = useMutation({
    mutationFn: (id: string) => apiPost(`/deduplication/candidates/${id}/merge`, {}),
    onSuccess: () => {
      pushToast('Duplicate records merged', 'success');
      void queryClient.invalidateQueries({ queryKey: ['duplicate-candidates'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const dismissMutation = useMutation({
    mutationFn: (id: string) => apiPost(`/deduplication/candidates/${id}/dismiss`, {}),
    onSuccess: () => {
      pushToast('Duplicate candidate dismissed', 'success');
      void queryClient.invalidateQueries({ queryKey: ['duplicate-candidates'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setCsvContent(await file.text());
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">CSV Imports & Duplicate Review</h1>
          <p className="text-sm text-slate-500">
            FastAPI-powered CSV normalization, column mapping, error reporting, and explainable duplicate review.
          </p>
        </div>
        <Button variant="outline" onClick={() => scanDuplicatesMutation.mutate()} disabled={scanDuplicatesMutation.isPending}>
          <ScanSearch className="h-4 w-4" /> Scan Leads for Duplicates
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Import Wizard</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input value={fileName} onChange={(e) => setFileName(e.target.value)} placeholder="File name" />
            <input type="file" accept=".csv,text/csv" onChange={(e) => void handleFileUpload(e)} className="text-sm" />
          </div>
          <textarea
            className="w-full rounded-md border border-slate-300 p-3 font-mono text-xs"
            rows={5}
            value={csvContent}
            onChange={(e) => setCsvContent(e.target.value)}
          />
          <div className="flex gap-3">
            <Button variant="outline" onClick={() => previewMutation.mutate()} disabled={previewMutation.isPending}>
              1. Preview & Map Columns
            </Button>
            {preview ? (
              <Button onClick={() => startImportMutation.mutate()} disabled={startImportMutation.isPending}>
                <Upload className="h-4 w-4" /> 2. Execute Import ({preview.total_rows} rows)
              </Button>
            ) : null}
          </div>

          {preview ? (
            <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-4 space-y-3">
              <p className="text-xs font-semibold text-blue-900">Column Mapping ({preview.total_rows} rows detected)</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {preview.headers.map((h) => (
                  <div key={h} className="flex items-center gap-2 text-xs">
                    <span className="font-medium w-28 truncate">{h}</span>
                    <Select
                      className="h-8 text-xs"
                      value={mapping[h] ?? ''}
                      onChange={(e) => setMapping((m) => ({ ...m, [h]: e.target.value }))}
                    >
                      <option value="">(Ignore)</option>
                      {TARGET_FIELDS.map((tf) => (
                        <option key={tf} value={tf}>{tf}</option>
                      ))}
                    </Select>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Import History</CardTitle>
          </CardHeader>
          <CardContent>
            {jobsQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (
              <ul className="space-y-3 text-sm">
                {(jobsQuery.data ?? []).map((j) => (
                  <li key={j.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{j.fileName}</span>
                      <div className="flex items-center gap-2">
                        <Badge variant={j.errorCount > 0 ? 'warning' : 'success'}>{j.status}</Badge>
                        <Button size="sm" variant="outline" onClick={() => setReportJobId(j.id)}>
                          <Eye className="h-3.5 w-3.5" /> Report
                        </Button>
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Total: {j.totalRows} · Imported: {j.successCount} · Duplicates: {j.duplicateCount} · Errors: {j.errorCount}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{formatDateTime(j.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Pending Duplicate Candidates ({dupsQuery.data?.length ?? 0})</CardTitle>
          </CardHeader>
          <CardContent>
            {dupsQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (dupsQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-slate-500">No pending duplicate candidates require review.</p>
            ) : (
              <ul className="space-y-3 text-sm">
                {(dupsQuery.data ?? []).map((d) => (
                  <li key={d.id} className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{d.entityType} Match</span>
                      <Badge variant="warning">{Math.round(d.confidenceScore * 100)}% confidence</Badge>
                    </div>
                    <p className="text-xs text-slate-600">{d.matchReasons.map((r) => r.detail).join(' · ')}</p>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => mergeMutation.mutate(d.id)}>
                        <GitMerge className="h-3.5 w-3.5" /> Merge
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => dismissMutation.mutate(d.id)}>
                        <XCircle className="h-3.5 w-3.5" /> Dismiss
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Modal open={!!reportJobId} onClose={() => setReportJobId(null)} title="Import Validation & Error Report">
        {jobDetailQuery.isLoading || !jobDetailQuery.data ? (
          <Skeleton className="h-36 w-full" />
        ) : (
          <div className="space-y-3 text-xs">
            <p className="font-semibold text-sm">{jobDetailQuery.data.fileName}</p>
            <p className="text-slate-600">
              Imported: {jobDetailQuery.data.successCount} · Flagged Duplicates: {jobDetailQuery.data.duplicateCount} · Errors: {jobDetailQuery.data.errorCount}
            </p>
            {(jobDetailQuery.data.errors ?? []).length === 0 ? (
              <p className="text-emerald-700">Zero row validation errors.</p>
            ) : (
              <ul className="space-y-1.5">
                {(jobDetailQuery.data.errors ?? []).map((e) => (
                  <li key={e.id} className="rounded border border-red-200 bg-red-50 p-2 text-red-900">
                    Row {e.rowNumber} ({e.fieldName || 'row'}): {e.message} [{e.errorCode}]
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
