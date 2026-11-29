'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { registerOrgSchema } from '@clientsphere/validation';
import type { z } from 'zod';
import type { AuthUserDto } from '@clientsphere/shared-types';
import { apiPost, extractApiError } from '@/lib/api-client';
import { useAuth, useToast } from '@/providers/app-providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

type RegisterForm = z.infer<typeof registerOrgSchema>;

export default function RegisterOrganizationPage() {
  const router = useRouter();
  const { setAuthenticated } = useAuth();
  const { pushToast } = useToast();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm>({
    resolver: zodResolver(registerOrgSchema),
  });

  const onSubmit = async (values: RegisterForm) => {
    setServerError(null);
    try {
      const res = await apiPost<{ accessToken: string; user: AuthUserDto }>(
        '/auth/register-organization',
        values
      );
      setAuthenticated(res.data.accessToken, res.data.user);
      pushToast('Organization provisioned successfully', 'success');
      router.push('/dashboard');
    } catch (err) {
      setServerError(extractApiError(err));
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Onboard New Enterprise Organization</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
            {serverError ? (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {serverError}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Organization Name</label>
                <Input placeholder="Stark Industries" {...register('organizationName')} />
                {errors.organizationName ? (
                  <p className="mt-1 text-xs text-red-600">{errors.organizationName.message}</p>
                ) : null}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Tenant Slug</label>
                <Input placeholder="stark-industries" {...register('organizationSlug')} />
                {errors.organizationSlug ? (
                  <p className="mt-1 text-xs text-red-600">{errors.organizationSlug.message}</p>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">First Name</label>
                <Input {...register('firstName')} />
                {errors.firstName ? <p className="mt-1 text-xs text-red-600">{errors.firstName.message}</p> : null}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Last Name</label>
                <Input {...register('lastName')} />
                {errors.lastName ? <p className="mt-1 text-xs text-red-600">{errors.lastName.message}</p> : null}
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Administrator Email</label>
              <Input type="email" {...register('email')} />
              {errors.email ? <p className="mt-1 text-xs text-red-600">{errors.email.message}</p> : null}
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Password</label>
              <Input type="password" placeholder="Min 10 chars, uppercase + number" {...register('password')} />
              {errors.password ? <p className="mt-1 text-xs text-red-600">{errors.password.message}</p> : null}
            </div>

            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Provisioning Tenant...' : 'Create Organization'}
            </Button>
          </form>

          <p className="mt-4 text-center text-xs text-slate-600">
            Already have an account?{' '}
            <Link href="/login" className="font-medium text-blue-700 hover:underline">
              Back to Sign In
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
