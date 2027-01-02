import { expect, test } from '@playwright/test';

test('makes a source by hand, and imports a file with it', async ({ page }) => {
  const name = `Hand made ${Date.now()}`;
  // The address sources had before
  await page.goto('/default/import-sources');
  await expect(page).toHaveURL(/\/import-export\?tab=sources/);
  await page.getByRole('button', { name: 'New source' }).click();
  const editor = page.getByRole('region', { name: 'New source' });
  await editor.getByLabel('Name', { exact: true }).fill(name);
  await expect(editor.getByLabel('Code')).toHaveValue(name.toLowerCase().replaceAll(' ', '-'));
  await editor.getByLabel('Identifier column').fill('Item number');
  await editor.getByRole('combobox', { name: 'Identifier system' }).click();
  await page.getByRole('option', { name: '(erp)' }).click();
  await editor.getByLabel('Column or field in the file').fill('items_per_carton');
  await editor.getByRole('button', { name: 'Add column' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  const source = page.getByRole('region', { name });
  await expect(source.getByText(/1 column mapped/)).toBeVisible();

  await page.getByRole('tab', { name: 'Import' }).click();
  await page.getByRole('combobox', { name: 'Source' }).click();
  await page.getByRole('option', { name }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'cartons.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Item number,items_per_carton\nNONE-1,4\n')
  });
  await page.getByRole('button', { name: 'Upload' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Attribute for items_per_carton' })
  ).toContainText('(items_per_carton)');

  // A look at another tab does not lose the mapping
  await page.getByRole('tab', { name: 'History' }).click();
  await page.getByRole('tab', { name: 'Import' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Start import' }).click();
  await expect(page).toHaveURL(/tab=history&run=/);
  await expect(page.getByRole('button', { name: 'Bulk actions' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click();

  // The next import starts over
  await page.getByRole('tab', { name: 'Import' }).click();
  await expect(page.getByRole('button', { name: 'Upload' })).toBeDisabled();
});

test('tells a BMEcat catalog by its file', async ({ page }) => {
  await page.goto('/default/import-export');
  const name = `Catalog ${Date.now()}`;
  await page.getByRole('tab', { name: 'Sources' }).click();
  await page.getByRole('button', { name: 'New source' }).click();
  const editor = page.getByRole('region', { name: 'New source' });
  await editor.getByLabel('Name', { exact: true }).fill(name);
  await editor.getByLabel('Identifier column').fill('supplier_aid');
  await editor.getByRole('combobox', { name: 'Identifier system' }).click();
  await page.getByRole('option', { name: '(erp)' }).click();
  await editor.getByLabel('Column or field in the file').fill('items_per_carton');
  await editor.getByRole('button', { name: 'Add column' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('region', { name })).toBeVisible();

  await page.getByRole('tab', { name: 'Import' }).click();
  const input = page.locator('input[type=file]');
  await input.setInputFiles({
    name: 'catalog.xml',
    mimeType: 'text/xml',
    buffer: Buffer.from('<BMECAT version="2005"></BMECAT>')
  });
  const start = page.getByRole('button', { name: 'Import catalog' });
  await expect(start).toBeDisabled();
  await page.getByRole('combobox', { name: 'Source' }).click();
  await page.getByRole('option', { name }).click();
  await expect(start).toBeEnabled();

  // Another file is another format
  await input.setInputFiles({
    name: 'prices.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('supplier_aid,items_per_carton\nA,1\n')
  });
  await expect(start).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Upload' })).toBeEnabled();
});
