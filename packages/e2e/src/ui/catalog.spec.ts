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

test('narrows the list by facets and keeps them in a saved view', async ({ page }) => {
  const filters = page.getByRole('region', { name: 'Filters' });
  // Counts records, so a colour of a variant counts its product once
  await filters.getByText('Colour', { exact: true }).click();
  await expect(filters.getByRole('checkbox', { name: 'Red' })).toBeVisible();
  await filters.getByRole('checkbox', { name: 'Red' }).click();
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
  await expect(page.getByText('1 records')).toBeVisible();
  // The other colours stay choosable
  await expect(filters.getByRole('checkbox', { name: 'Blue' })).toBeVisible();

  await page.getByRole('button', { name: 'Save view' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Red things');
  await dialog.getByRole('button', { name: /save|create/i }).click();
  await page.getByRole('button', { name: 'All records' }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await page.getByRole('button', { name: /^Red things/ }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Remove filter Colour: Red' }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
});
