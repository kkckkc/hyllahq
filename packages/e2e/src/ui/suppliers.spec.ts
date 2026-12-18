import { expect, test } from '@playwright/test';

test('sets up a supplier and opens a data request', async ({ page }) => {
  await page.goto('/default/settings/suppliers');
  await page.getByRole('button', { name: 'New supplier' }).click();
  const dialog = page.getByRole('dialog', { name: 'New supplier' });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Acme Outdoor');
  await dialog.getByRole('textbox', { name: 'Code', exact: true }).fill('acme-outdoor');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Acme Outdoor' })).toBeVisible();
  await expect(page.getByText('supplier:acme-outdoor')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Records' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'People' })).toBeVisible();

  await page.getByRole('button', { name: 'New data request' }).click();
  const request = page.getByRole('dialog', { name: 'New data request' });
  await expect(request.getByRole('checkbox', { name: 'Brand' })).toBeVisible();
  // Nothing can be asked for before something is chosen
  await expect(request.getByRole('button', { name: 'Create', exact: true })).toBeDisabled();
  await request.getByRole('button', { name: 'Cancel' }).click();

  // A supplier without records has nothing to ask for
  await page.getByRole('link', { name: 'All suppliers' }).click();
  await expect(page.getByRole('cell', { name: 'Acme Outdoor' })).toBeVisible();
});

test('has no portal for someone who belongs to no supplier', async ({ page }) => {
  const response = await page.request.get('/api/supplier/requests');
  expect(response.status()).toBe(403);
});
