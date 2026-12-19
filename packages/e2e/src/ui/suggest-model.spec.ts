import { expect, test } from '@playwright/test';

const SAMPLE = ['SKU,Title,Colour,Note', 'A-1,Runner,Red,first', 'A-2,Walker,Blue,second'].join(
  '\n'
);

// The model is a stub (see support/modelStub.mjs) that always suggests the same
test('suggests a model from a file, and creates what is kept of it', async ({ page }) => {
  const created = await page.request.post('/api/workspaces', {
    data: { id: 'suggested-model', name: 'Suggested model' }
  });
  expect(created.ok()).toBe(true);
  const codes = async (path: string) =>
    (
      (await (await page.request.get(`/api/workspaces/suggested-model/${path}`)).json()) as {
        code: string;
      }[]
    ).map(item => item.code);

  await page.goto('/suggested-model/entity-types');
  await page.getByRole('link', { name: 'Suggest model…' }).click();
  await page.getByLabel('Sample file').setInputFiles({
    name: 'articles.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(SAMPLE)
  });
  await page.getByRole('button', { name: 'Suggest model' }).click();
  await expect(page.getByRole('heading', { name: 'Review the suggestion' })).toBeVisible();
  await expect(page.getByText('Runner · Walker')).toBeVisible();
  expect(await codes('attributes')).not.toContain('e2e_title');

  await page.getByRole('checkbox', { name: 'Use E2E note' }).click();
  const code = page.getByRole('textbox', { name: 'Code of E2E title' });
  await code.fill('e2e_colour');
  await code.blur();
  await expect(page.getByText('Another item has that code')).toBeVisible();
  await expect(code).toHaveValue('e2e_title');
  await code.fill('e2e_heading');
  await code.blur();
  await page.getByRole('button', { name: 'Settings of E2E colour' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Option label').first().fill('Bright red');
  await dialog.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('button', { name: 'Preview changes' }).click();
  const preview = page.getByRole('region', { name: 'Preview' });
  await expect(preview.getByText('e2e_heading')).toBeVisible();
  await expect(preview.getByText('Note: it gives no attribute')).toBeVisible();
  expect(await codes('attributes')).not.toContain('e2e_heading');
  await preview.getByRole('button', { name: 'Create model' }).click();
  await expect(page.getByText('The model was created.')).toBeVisible();

  const attributes = await codes('attributes');
  expect(attributes).toEqual(expect.arrayContaining(['e2e_heading', 'e2e_colour', 'e2e_maker']));
  expect(attributes).not.toContain('e2e_note');
  expect(await codes('entity-types')).toEqual(expect.arrayContaining(['e2e_article', 'e2e_maker']));
  expect(await codes('import-sources')).toEqual(['e2e_erp']);
  await expect(page.getByRole('link', { name: 'Import records' })).toBeVisible();
});
