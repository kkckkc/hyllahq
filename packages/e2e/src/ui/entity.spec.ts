import { expect, test } from '@playwright/test';

// Creates its own record, so the seeded ones stay as they are
test('creates a record and edits its brand', async ({ page }) => {
  const name = `E2E Product ${Date.now()}`;

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();

  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Brand', { exact: true }).fill('Nordkap');
  await page.getByRole('button', { name: 'Create record' }).click();
  // The form to create it has a Brand field too, so wait for the record's own page
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Nordkap');
  await page.getByLabel('Brand', { exact: true }).fill('Solvik');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  await page.reload();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Solvik');
});
