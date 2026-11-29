'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema } from '@clientsphere/validation';
import type { z } from 'zod';
import type { AuthUserDto } from '@clientsphere/shared-types';
import { apiPost, extractApiError } from '@/lib/api-client';
import { useAuth, useToast } from '@/providers/app-providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const { setAuthenticated } = useAuth();
  const { pushToast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', organizationSlug: '' },
  });

  const onSubmit = async (values: LoginForm) => {
    setServerError(null);
    try {
      const payload = {
        ...values,
        organizationSlug: values.organizationSlug?.trim() || undefined,
      };
      const res = await apiPost<{ accessToken: string; user: AuthUserDto }>('/auth/login', payload);
      setAuthenticated(res.data.accessToken, res.data.user);
      pushToast(`Signed in to ${res.data.user.organizationName}`, 'success');
      router.push('/dashboard');
    } catch (err) {
      setServerError(extractApiError(err));
    }
  };

  const fillSeedDemo = (email: string) => {
    setValue('email', email);
    setValue('password', 'ClientSphere!2026');
    setValue('organizationSlug', 'acme-cloud');
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center text-white">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-lg font-bold">
            CS
          </div>
          <h1 className="mt-3 text-2xl font-bold tracking-tight">ClientSphere Enterprise CRM</h1>
          <p className="mt-1 text-sm text-slate-400">Multi-tenant Revenue & Pipeline Platform</p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Sign in to your organization</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              {serverError ? (
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  {serverError}
                </div>
              ) : null}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="email">
                  Work Email
                </label>
                <Input id="email" type="email" placeholder="admin@acme.clientsphere.local" {...register('email')} />
                {errors.email ? <p className="mt-1 text-xs text-red-600">{errors.email.message}</p> : null}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="password">
                  Password
                </label>
                <Input id="password" type="password" placeholder="••••••••" {...register('password')} />
                {errors.password ? <p className="mt-1 text-xs text-red-600">{errors.password.message}</p> : null}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700" htmlFor="orgSlug">
                  Organization Slug (optional)
                </label>
                <Input id="orgSlug" placeholder="acme-cloud" {...register('organizationSlug')} />
              </div>

              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? 'Signing in...' : 'Sign In'}
              </Button>
            </form>

            <div className="mt-4 flex items-center justify-between text-xs text-slate-600">
              <Link href="/forgot-password" className="hover:text-blue-700">
                Forgot password?
              </Link>
              <Link href="/register" className="font-medium text-blue-700 hover:underline">
                Onboard new organization
              </Link>
            </div>

            <div className="mt-5 border-t border-slate-100 pt-4">
              <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Synthetic Seed Shortcuts (Dev Only)
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <Button variant="outline" size="sm" onClick={() => fillSeedDemo('admin@acme.clientsphere.local')}>
                  Admin
                </Button>
                <Button variant="outline" size="sm" onClick={() => fillSeedDemo('manager@acme.clientsphere.local')}>
                  Manager
                </Button>
                <Button variant="outline" size="sm" onClick={() => fillSeedDemo('rep1@acme.clientsphere.local')}>
                  Sales Rep
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
