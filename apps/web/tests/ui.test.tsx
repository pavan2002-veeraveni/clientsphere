import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  usePathname: () => '/dashboard',
}));

import LoginPage from '@/app/(auth)/login/page';
import { EmptyState, ErrorState } from '@/components/ui/input';
import { AppProviders } from '@/providers/app-providers';

describe('ClientSphere Frontend UI & Validation Tests', () => {
  it('renders EmptyState and ErrorState with retry callback', () => {
    const onRetry = vi.fn();
    render(
      <div>
        <EmptyState title="No deals" description="Add a deal" />
        <ErrorState message="Backend offline" onRetry={onRetry} />
      </div>
    );
    expect(screen.getByText('No deals')).toBeInTheDocument();
    expect(screen.getByText('Backend offline')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders LoginPage with synthetic shortcut buttons and validates input', async () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <AppProviders>
          <LoginPage />
        </AppProviders>
      </QueryClientProvider>
    );

    expect(screen.getByText('ClientSphere Enterprise CRM')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Admin' }));
    const emailInput = screen.getByLabelText('Work Email') as HTMLInputElement;
    expect(emailInput.value).toBe('admin@acme.clientsphere.local');
  });
});
