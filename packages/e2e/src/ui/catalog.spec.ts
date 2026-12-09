import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
});

test('lists the seeded products', async ({ page }) => {
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
});

test('searches records', async ({ page }) => {
  await page.getByLabel('Search records').fill('Merino');
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
});

test('filters on status', async ({ page }) => {
  await page
    .getByRole('tablist', { name: 'Status' })
    .getByRole('tab', { name: /archived/i })
    .click();
  await expect(page.getByRole('link', { name: 'Canvas Tote Bag 2023' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
});
