'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Shield } from 'lucide-react';
import { apiGet, apiPost, extractApiError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/utils';
import { useAuth, useToast } from '@/providers/app-providers';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ErrorState, Input, Modal, Select, Skeleton } from '@/components/ui/input';

interface OrgContext {
  organization: { id: string; name: string; slug: string; plan: string };
  users: Array<{
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    jobTitle: string | null;
    status: string;
    userRoles: Array<{ role: { code: string; name: string } }>;
  }>;
  teams: Array<{ id: string; name: string; members: Array<{ user: { firstName: string; lastName: string } }> }>;
  roles: Array<{ id: string; code: string; name: string; rolePermissions: Array<{ permission: { resource: string; action: string } }> }>;
  customFields: Array<{ id: string; entityType: string; key: string; label: string; fieldType: string }>;
}

interface AuditLogItem {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string;
  isSensitive: boolean;
  createdAt: string;
  actor: { firstName: string; lastName: string; email: string } | null;
}

export default function SettingsPage() {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const { pushToast } = useToast();
  const [userOpen, setUserOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('ClientSphere!2026');
  const [roleCode, setRoleCode] = useState('SALES_REP');

  const orgQuery = useQuery({
    queryKey: ['org-settings'],
    queryFn: async () => (await apiGet<OrgContext>('/organizations/current')).data,
  });

  const auditQuery = useQuery({
    queryKey: ['audit-logs'],
    enabled: hasPermission('audit:read'),
    queryFn: async () => (await apiGet<AuditLogItem[]>('/audit', { limit: 30 })).data,
  });

  const createUserMutation = useMutation({
    mutationFn: () => apiPost('/organizations/users', { email, firstName, lastName, password, roleCode }),
    onSuccess: () => {
      pushToast('User provisioned in organization', 'success');
      setUserOpen(false);
      setEmail('');
      setFirstName('');
      setLastName('');
      void queryClient.invalidateQueries({ queryKey: ['org-settings'] });
    },
    onError: (err) => pushToast(extractApiError(err), 'error'),
  });

  if (orgQuery.isLoading) return <Skeleton className="h-96 w-full" />;
  if (orgQuery.error || !orgQuery.data) return <ErrorState message={extractApiError(orgQuery.error)} />;

  const org = orgQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Organization & Security Settings</h1>
          <p className="text-sm text-slate-500">
            Tenant: {org.organization.name} ({org.organization.slug}) · Plan: {org.organization.plan}
          </p>
        </div>
        {hasPermission('organization:manage') ? (
          <Button onClick={() => setUserOpen(true)}>
            <Plus className="h-4 w-4" /> Provision User
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Users & Role Assignments ({org.users.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {org.users.map((u) => (
                <li key={u.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
                  <div>
                    <p className="font-medium">{u.firstName} {u.lastName}</p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </div>
                  <div className="flex gap-1.5">
                    {u.userRoles.map((ur) => (
                      <Badge key={ur.role.code} variant="info">{ur.role.code}</Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-blue-700" /> RBAC Roles & Teams
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">Sales Teams</h4>
              {org.teams.map((t) => (
                <div key={t.id} className="rounded border border-slate-200 px-3 py-2 mb-2">
                  <p className="font-medium">{t.name}</p>
                  <p className="text-xs text-slate-500">
                    Members: {t.members.map((m) => `${m.user.firstName} ${m.user.lastName}`).join(', ') || 'None'}
                  </p>
                </div>
              ))}
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold uppercase text-slate-500">System Roles Matrix</h4>
              <div className="space-y-1.5">
                {org.roles.map((r) => (
                  <div key={r.id} className="flex items-center justify-between text-xs border-b border-slate-100 pb-1">
                    <span className="font-medium">{r.name}</span>
                    <Badge>{r.rolePermissions.length} permissions</Badge>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {hasPermission('audit:read') ? (
        <Card>
          <CardHeader>
            <CardTitle>Immutable Audit Trail</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 uppercase text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Timestamp</th>
                    <th className="px-3 py-2">Actor</th>
                    <th className="px-3 py-2">Action</th>
                    <th className="px-3 py-2">Resource</th>
                    <th className="px-3 py-2">Sensitivity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(auditQuery.data ?? []).map((log) => (
                    <tr key={log.id}>
                      <td className="px-3 py-2 text-slate-500">{formatDateTime(log.createdAt)}</td>
                      <td className="px-3 py-2">{log.actor ? `${log.actor.firstName} ${log.actor.lastName}` : 'System'}</td>
                      <td className="px-3 py-2 font-medium">{log.action}</td>
                      <td className="px-3 py-2">{log.resourceType}:{log.resourceId.slice(0, 8)}</td>
                      <td className="px-3 py-2">
                        {log.isSensitive ? <Badge variant="warning">Sensitive</Badge> : <Badge>Standard</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Modal open={userOpen} onClose={() => setUserOpen(false)} title="Provision Organization User">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Input placeholder="First Name" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            <Input placeholder="Last Name" value={lastName} onChange={(e) => setLastName(e.target.value)} />
          </div>
          <Input type="email" placeholder="Work Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input type="password" placeholder="Initial Password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Select value={roleCode} onChange={(e) => setRoleCode(e.target.value)}>
            <option value="SALES_REP">Sales Representative</option>
            <option value="SALES_MANAGER">Sales Manager</option>
            <option value="MARKETING_USER">Marketing User</option>
            <option value="SUPPORT_USER">Support User</option>
            <option value="CRM_ADMIN">CRM Administrator</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setUserOpen(false)}>Cancel</Button>
            <Button onClick={() => createUserMutation.mutate()} disabled={!email || !firstName}>
              Create User
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
