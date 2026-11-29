'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Mail, PhoneCall, Plus, ShieldCheck } from 'lucide-react';
import { apiGet, apiPost, extractApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';
import { useToast } from '@/providers/app-providers';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Modal, Select, Skeleton } from '@/components/ui/input';

interface IntegrationOverview {
  sandboxDisclaimer: string;
  integrations: Array<{ id: string; type: string; name: string; status: string; isSandbox: boolean }>;
  templates: Array<{ id: string; name: string; subject: string; bodyText: string }>;
  calendarEvents: Array<{ id: string; title: string; startAt: string; location: string | null }>;
}

interface ConsentItem {
  id: string;
  email: string | null;
  channel: string;
  status: string;
  source: string;
  recordedAt: string;
}

export default function IntegrationsPage() {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [toAddress, setToAddress] = useState('jordan.ellis@helioscloud.example.com');
  const [subject, setSubject] = useState('Enterprise Sandbox Follow-Up');
  const [bodyText, setBodyText] = useState('Sharing our ClientSphere implementation checklist.');
  const [meetingTitle, setMeetingTitle] = useState('Executive Security Architecture Review');
  const [consentEmail, setConsentEmail] = useState('');
  const [consentStatus, setConsentStatus] = useState('GRANTED');
  const [templateOpen, setTemplateOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplSubject, setTplSubject] = useState('');
  const [tplBody, setTplBody] = useState('');

  const integQuery = useQuery({
    queryKey: ['integrations-overview'],
    queryFn: async () => (await apiGet<IntegrationOverview>('/integrations')).data,
  });

  const consentQuery = useQuery({
    queryKey: ['consent-records'],
    queryFn: async () => (await apiGet<ConsentItem[]>('/integrations/consent')).data,
  });

  const emailMutation = useMutation({
    mutationFn: () => apiPost('/integrations/email/send', { toAddress, subject, bodyText }),
    onSuccess: () => {
      pushToast('Sandbox email recorded and delivered', 'success');
      void queryClient.invalidateQueries({ queryKey: ['activities'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const calMutation = useMutation({
    mutationFn: () =>
      apiPost('/integrations/calendar/events', {
        title: meetingTitle,
        startAt: new Date(Date.now() + 86_400_000).toISOString(),
        endAt: new Date(Date.now() + 90_000_000).toISOString(),
      }),
    onSuccess: () => {
      pushToast('Sandbox calendar meeting scheduled', 'success');
      void queryClient.invalidateQueries({ queryKey: ['integrations-overview'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const telephonySimMutation = useMutation({
    mutationFn: () =>
      apiPost('/integrations/telephony/simulate', {
        direction: 'OUTBOUND',
        toNumber: '+14155550101',
        durationSeconds: 315,
        summary: 'Simulated discovery call completed in sandbox telephony adapter.',
      }),
    onSuccess: () => {
      pushToast('Mock telephony call activity logged', 'success');
      void queryClient.invalidateQueries({ queryKey: ['activities'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const templateMutation = useMutation({
    mutationFn: () => apiPost('/integrations/templates', { name: tplName, subject: tplSubject, bodyText: tplBody }),
    onSuccess: () => {
      pushToast('Email template saved', 'success');
      setTplName('');
      setTplSubject('');
      setTplBody('');
      setTemplateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['integrations-overview'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  const consentMutation = useMutation({
    mutationFn: () =>
      apiPost('/integrations/consent', {
        email: consentEmail,
        channel: 'EMAIL',
        status: consentStatus,
        source: 'PREFERENCE_CENTER',
      }),
    onSuccess: () => {
      pushToast('Consent status persisted', 'success');
      setConsentEmail('');
      void queryClient.invalidateQueries({ queryKey: ['consent-records'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  if (integQuery.isLoading) return <Skeleton className="h-80 w-full" />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Integrations & Consent Center</h1>
        <p className="text-sm text-amber-700 font-medium">{integQuery.data?.sandboxDisclaimer}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {(integQuery.data?.integrations ?? []).map((item) => (
          <Card key={item.id}>
            <CardContent className="pt-5 space-y-2">
              <div className="flex items-center justify-between">
                <Badge variant="warning">SANDBOX</Badge>
                <Badge variant="success">{item.status}</Badge>
              </div>
              <p className="font-semibold text-slate-900 text-sm">{item.name}</p>
              <p className="text-xs text-slate-500">{item.type}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-blue-700" /> Email Sandbox & Templates
            </CardTitle>
            <Button size="sm" variant="outline" onClick={() => setTemplateOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> New Template
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input value={toAddress} onChange={(e) => setToAddress(e.target.value)} placeholder="Recipient email" />
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" />
            <textarea className="w-full rounded-md border border-slate-300 p-2 text-sm" rows={3} value={bodyText} onChange={(e) => setBodyText(e.target.value)} />
            <Button onClick={() => emailMutation.mutate()} disabled={emailMutation.isPending}>
              Send via Sandbox SMTP
            </Button>
            {(integQuery.data?.templates ?? []).length > 0 ? (
              <div className="border-t border-slate-100 pt-2 text-xs space-y-1">
                <p className="font-semibold text-slate-600">Saved Templates</p>
                {integQuery.data!.templates.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSubject(t.subject);
                      setBodyText(t.bodyText);
                    }}
                    className="block w-full rounded border border-slate-200 px-2.5 py-1.5 text-left hover:bg-slate-50"
                  >
                    <span className="font-medium">{t.name}</span> — {t.subject}
                  </button>
                ))}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-blue-700" /> Calendar Sandbox & Telephony Mock
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input value={meetingTitle} onChange={(e) => setMeetingTitle(e.target.value)} />
              <Button onClick={() => calMutation.mutate()}>Schedule</Button>
            </div>
            <ul className="space-y-1.5 text-xs">
              {(integQuery.data?.calendarEvents ?? []).map((ev) => (
                <li key={ev.id} className="flex justify-between rounded border border-slate-100 px-3 py-2">
                  <span className="font-medium">{ev.title}</span>
                  <span className="text-slate-500">{formatDateTime(ev.startAt)}</span>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <span><PhoneCall className="inline h-3.5 w-3.5 mr-1" /> Simulate mock telephony call event</span>
              <Button size="sm" variant="outline" onClick={() => telephonySimMutation.mutate()} disabled={telephonySimMutation.isPending}>
                Simulate Call
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700" /> Consent & Opt-Out Governance
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Input className="max-w-xs" placeholder="Contact email" value={consentEmail} onChange={(e) => setConsentEmail(e.target.value)} />
            <Select className="w-40" value={consentStatus} onChange={(e) => setConsentStatus(e.target.value)}>
              <option value="GRANTED">GRANTED</option>
              <option value="REVOKED">REVOKED</option>
            </Select>
            <Button disabled={!consentEmail} onClick={() => consentMutation.mutate()}>Record Email Consent</Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-600">
                <tr>
                  <th className="px-3 py-2">Email</th>
                  <th className="px-3 py-2">Channel</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(consentQuery.data ?? []).map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 font-medium">{c.email || '—'}</td>
                    <td className="px-3 py-2">{c.channel}</td>
                    <td className="px-3 py-2"><Badge variant={c.status === 'GRANTED' ? 'success' : 'danger'}>{c.status}</Badge></td>
                    <td className="px-3 py-2">{c.source}</td>
                    <td className="px-3 py-2 text-slate-500">{formatDateTime(c.recordedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Modal open={templateOpen} onClose={() => setTemplateOpen(false)} title="Create Sandbox Email Template">
        <div className="space-y-3">
          <Input placeholder="Template Name" value={tplName} onChange={(e) => setTplName(e.target.value)} />
          <Input placeholder="Subject" value={tplSubject} onChange={(e) => setTplSubject(e.target.value)} />
          <textarea className="w-full rounded-md border border-slate-300 p-2 text-sm" rows={4} placeholder="Body text..." value={tplBody} onChange={(e) => setTplBody(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTemplateOpen(false)}>Cancel</Button>
            <Button disabled={!tplName || !tplSubject} onClick={() => templateMutation.mutate()}>Save Template</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
