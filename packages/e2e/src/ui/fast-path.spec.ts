import { expect, test } from '@playwright/test';

test('sets up price and stock updates on a delivery target', async ({ page }) => {
  await page.goto('/default/channels/web');
  await page.getByRole('button', { name: 'Deliveries', exact: true }).click();
  await page.getByRole('button', { name: 'New delivery target' }).click();
  const editor = page.getByRole('dialog', { name: 'New delivery target' });
  const enabled = editor.getByRole('checkbox', { name: 'Send changes every 5 minutes' });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Stock hook');
  await editor.getByRole('radio', { name: /^Releases/ }).check();
  // A file kept for download is not sent anywhere
  await expect(enabled).toBeHidden();
  await editor.getByRole('combobox').first().selectOption('http');
  await editor.getByRole('textbox', { name: 'URL' }).fill('https://example.com/receive');
  await editor.locator('input[type=password]').fill('delivery-signing-secret');

  await enabled.check();
  // A rollback leaves the updated fields as they are, so it can be tracked too
  await expect(editor.getByRole('combobox', { name: 'Rollback tracking' })).toBeVisible();
  const updated = editor.getByRole('combobox', { name: 'Fields to update' });
  const field = await updated.locator('option').nth(1).getAttribute('value');
  await updated.selectOption(field);
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();

  const row = page.getByRole('row').filter({ hasText: 'Stock hook' });
  await expect(row).toContainText('Price and stock updates: None sent yet');
  const response = await page.request.get('/api/workspaces/default/channels/web/deliveries');
  const targets = (await response.json()) as { name: string; fast_path: unknown }[];
  expect(targets.find(target => target.name === 'Stock hook')?.fast_path).toEqual({
    fields: [field],
    key_fields: []
  });

  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(row).toBeHidden();
});
