import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('copies the model to another workspace after a preview', async ({ page }) => {
  const created = await page.request.post('/api/workspaces', {
    data: { id: 'model-copy', name: 'Model copy' }
  });
  expect(created.ok()).toBe(true);

  await page.goto('/default/settings/model');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export model' }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('default-model.json');
  const model = JSON.parse(await readFile(await download.path(), 'utf8')) as { format: string };
  expect(model.format).toBe('hyllahq.model');

  await page.goto('/model-copy/settings/model');
  await page.getByLabel('Model file from another workspace').setInputFiles(await download.path());
  const preview = page.getByRole('region', { name: 'Preview' });
  await expect(preview.getByRole('heading', { name: 'Attributes' })).toBeVisible();
  await preview.getByRole('button', { name: 'Import' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();

  const attributes = await page.request.get('/api/workspaces/model-copy/attributes');
  expect(await attributes.json()).toContainEqual(expect.objectContaining({ code: 'brand' }));
});
