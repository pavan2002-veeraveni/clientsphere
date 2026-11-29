'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { forgotPasswordSchema } from '@clientsphere/validation';
import type { z } from 'zod';
import { apiPost, extractApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

type ForgotForm = z.infer<typeof forgotPasswordSchema>;

export default function ForgotPasswordPage() {
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<ForgotForm>({
    resolver: zodResolver(forgotPasswordSchema),
  });

  const onSubmit = async (values: ForgotForm) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiPost<{ resetRequested: boolean; sandboxResetToken?: string }>(
        '/auth/forgot-password',
        values
      );
      setNotice(
        res.data.sandboxResetToken
          ? `Reset token (sandbox): ${res.data.sandboxResetToken}`
          : 'If an account matches, password reset instructions have been dispatched.'
      );
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Reset Password</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {notice ? <div className="rounded bg-blue-50 p-3 text-xs text-blue-900 break-all">{notice}</div> : null}
            {error ? <div className="rounded bg-red-50 p-3 text-xs text-red-800">{error}</div> : null}
            <Input type="email" placeholder="Work email" {...register('email')} />
            <Input placeholder="Organization slug (optional)" {...register('organizationSlug')} />
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Sending...' : 'Request Password Reset'}
            </Button>
          </form>
          <div className="mt-4 flex justify-between text-xs text-slate-600">
            <Link href="/login" className="hover:underline">Back to Sign In</Link>
            <Link href="/reset-password" className="text-blue-700 hover:underline">Have a token?</Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
