import { expect, test } from '@playwright/test';

test('links files to a record by their names, after a preview', async ({ page }) => {
  const base = '/api/workspaces/default';
  const types = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    code: string;
  }[];
  const product = types.find(type => type.code === 'product')!;
  const defined = await page.request.post(`${base}/entity-types/${product.id}/identifier-types`, {
    data: { code: 'bulk', label: 'Bulk', format: 'text' }
  });
  // Another run may have defined it
  expect([201, 409]).toContain(defined.status());
  const created = await page.request.post(`${base}/entities`, {
    data: { entity_type_id: product.id }
  });
  expect(created.ok()).toBe(true);
  const { id } = (await created.json()) as { id: string };
  const identified = await page.request.post(`${base}/entities/${id}/identifiers`, {
    data: { system: 'bulk', identifier: 'BULK-1' }
  });
  expect(identified.ok()).toBe(true);

  await page.goto('/default/assets');
  await page.getByRole('button', { name: 'Link by file name' }).click();
  const dialog = page.getByRole('dialog');
  const file = (name: string) => ({
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.7 ${name}`)
  });
  await dialog
    .getByLabel('Files')
    .setInputFiles([file('BULK-1_certificate.pdf'), file('NOPE_certificate.pdf')]);
  await dialog.getByLabel('Identifier system').selectOption('bulk');
  await dialog.getByRole('button', { name: 'Preview' }).click();

  await expect(dialog.getByRole('row', { name: /NOPE_certificate/ })).toContainText(
    'No record has this identifier'
  );
  await expect(dialog.getByRole('row', { name: /BULK-1_certificate/ })).toContainText('Ready');
  await dialog.getByRole('button', { name: 'Link 1 file' }).click();
  await expect(dialog.getByRole('row', { name: /BULK-1_certificate/ })).toContainText('Linked');

  const links = (await (await page.request.get(`${base}/entities/${id}/assets`)).json()) as {
    role: string;
  }[];
  expect(links.map(link => link.role)).toEqual(['certificate']);
});
