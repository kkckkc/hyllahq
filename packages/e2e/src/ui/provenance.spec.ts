import { expect, test } from '@playwright/test';

// Creates its own record, so the seeded ones stay as they are
test('shows where a value came from', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  await page.getByLabel('Name', { exact: true }).fill(`E2E Provenance ${Date.now()}`);
  await page.getByLabel('Brand', { exact: true }).fill('Nordkap');
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Nordkap');

  // The field of the brand holds the chip that opens its provenance
  const brand = page
    .getByLabel('Brand', { exact: true })
    .locator('xpath=ancestor::*[.//button[@aria-label="Where this value came from"]][1]');
  await brand.getByRole('button', { name: 'Where this value came from' }).click();

  const details = page.getByRole('dialog', { name: 'Where this value came from' });
  await expect(details).toBeVisible();
  await expect(details.getByRole('definition').filter({ hasText: 'Hand edit' })).toBeVisible();
  await expect(details.getByText('Just now')).toBeVisible();
});
