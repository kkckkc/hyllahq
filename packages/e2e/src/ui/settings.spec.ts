import { expect, test } from '@playwright/test';

test('shows the seeded attributes', async ({ page }) => {
  await page.goto('/attributes');
  await expect(page.getByText('Brand', { exact: true }).first()).toBeVisible();
});

test('shows the seeded category trees', async ({ page }) => {
  await page.goto('/category-trees');
  await expect(page.getByRole('heading').first()).toBeVisible();
});
