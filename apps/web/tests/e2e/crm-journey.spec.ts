import { expect, test } from '@playwright/test';

test.describe('ClientSphere Critical E2E Journeys', () => {
  test('renders login page, organization onboarding link, and validates credentials', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText('ClientSphere Enterprise CRM')).toBeVisible();
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByText(/Invalid email/i)).toBeVisible();

    await page.getByRole('link', { name: 'Onboard new organization' }).click();
    await expect(page).toHaveURL(/\/register$/);
    await expect(page.getByText('Onboard New Enterprise Organization')).toBeVisible();
  });

  test('authenticated dashboard and CRM navigation journey (requires running API + seeded DB)', async ({ page }) => {
    test.skip(!process.env.E2E_LIVE_STACK, 'Requires E2E_LIVE_STACK=1 with seeded Postgres + API + Web running');
    await page.goto('/login');
    await page.getByRole('button', { name: 'Admin' }).click();
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText('Executive CRM Overview')).toBeVisible();

    await page.getByRole('link', { name: 'Contacts' }).click();
    await expect(page).toHaveURL(/\/contacts$/);
    await expect(page.getByText('Jordan Ellis')).toBeVisible();

    await page.getByRole('link', { name: 'Pipelines' }).click();
    await expect(page).toHaveURL(/\/pipelines$/);
    await expect(page.getByText('Kanban Board')).toBeVisible();
  });
});
