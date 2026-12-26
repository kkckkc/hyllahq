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

test('shows in words what a smart category would follow after the import', async ({ page }) => {
  const base = '/api/workspaces/default';
  const code = `copied_${Date.now()}`;
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}${path}`, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  const types = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    code: string;
  }[];
  const type = types.find(one => one.code === 'product')!;
  const criteria = (values: string[]) => ({
    entity_type_id: type.id,
    record_filter: { match: 'all', conditions: [{ field: 'status', op: 'any_of', values }] }
  });
  await post('/category-trees', { code, label: code, kind: 'channel' });
  const category = await post(`/category-trees/${code}/categories`, {
    code: 'smart',
    label: 'Copied smart',
    criteria: criteria(['draft'])
  });
  const model = await (await page.request.get(`${base}/model`)).text();
  const changed = await page.request.patch(`${base}/categories/${category.id}`, {
    data: { criteria: criteria(['archived']) }
  });
  expect(changed.ok()).toBe(true);

  await page.goto('/default/settings/model');
  await page.getByLabel('Model file from another workspace').setInputFiles({
    name: 'model.json',
    mimeType: 'application/json',
    buffer: Buffer.from(model)
  });
  const row = page
    .getByRole('table', { name: 'Categories' })
    .getByRole('row')
    .filter({ hasText: 'Copied smart' });
  await expect(row).toContainText(/Now:.*archived.*After the import:.*draft/i);

  await page
    .getByRole('region', { name: 'Preview' })
    .getByRole('button', { name: 'Import' })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toBeVisible();
  const after = await page.request.get(`${base}/categories/${category.id}`);
  expect(await after.json()).toMatchObject({
    criteria: { record_filter: { conditions: [{ values: ['draft'] }] } }
  });
});
