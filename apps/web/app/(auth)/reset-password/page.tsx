'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { resetPasswordSchema } from '@clientsphere/validation';
import type { z } from 'zod';
import { apiPost, extractApiError } from '@/lib/api-client';
import { useToast } from '@/providers/app-providers';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

type ResetForm = z.infer<typeof resetPasswordSchema>;

export default function ResetPasswordPage() {
  const router = useRouter();
  const { pushToast } = useToast();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { isSubmitting } } = useForm<ResetForm>({
    resolver: zodResolver(resetPasswordSchema),
  });

  const onSubmit = async (values: ResetForm) => {
    setError(null);
    try {
      await apiPost('/auth/reset-password', values);
      pushToast('Password reset successfully; sign in with new credentials', 'success');
      router.push('/login');
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Complete Password Reset</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {error ? <div className="rounded bg-red-50 p-3 text-xs text-red-800">{error}</div> : null}
            <Input placeholder="Reset token" {...register('token')} />
            <Input type="password" placeholder="New password (min 10 chars)" {...register('newPassword')} />
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Updating...' : 'Reset Password'}
            </Button>
          </form>
          <p className="mt-4 text-center text-xs text-slate-600">
            <Link href="/login" className="text-blue-700 hover:underline">Back to Sign In</Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
