import { expect, test } from '@playwright/test';
import { chooseForTarget, createTarget, editTarget, fileForm, saveFile } from '../support/targets';

test('sets up price and stock updates on a delivery target', async ({ page }) => {
  const settings = fileForm(page);
  const enabled = settings.getByRole('checkbox', { name: 'Send changes every 5 minutes' });
  await createTarget(page, 'Stock hook', { updates: /^By releases/ });
  // A file kept for download is not sent anywhere
  await expect(settings.getByRole('heading', { name: 'File and rules' })).toBeVisible();
  await expect(enabled).toBeHidden();
  await editTarget(page, 'Destination', async dialog => {
    await dialog.getByRole('radio', { name: /^HTTP push/ }).check();
    await dialog.getByRole('textbox', { name: 'URL' }).fill('https://example.com/receive');
    await dialog.locator('input[type=password]').fill('delivery-signing-secret');
  });

  await enabled.check();
  const updated = settings.getByRole('combobox', { name: 'Fields to update' });
  const field = await updated.locator('option').nth(1).getAttribute('value');
  await updated.selectOption(field);
  await saveFile(page);
  // A rollback leaves the updated fields as they are, so it can be tracked too
  await editTarget(page, 'Updates', dialog =>
    expect(dialog.getByRole('combobox', { name: 'Rollback tracking' })).toBeVisible()
  );

  await expect(page.getByText('Price and stock updates: None sent yet')).toBeVisible();
  const response = await page.request.get('/api/workspaces/default/channels/web/deliveries');
  const targets = (await response.json()) as { name: string; fast_path: unknown }[];
  expect(targets.find(target => target.name === 'Stock hook')?.fast_path).toEqual({
    fields: [field],
    key_fields: []
  });

  await chooseForTarget(page, 'Stock hook', /^Delete/);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/channels\/web\?tab=targets$/);
  await expect(page.getByRole('link', { name: 'Stock hook' })).toHaveCount(0);
});
