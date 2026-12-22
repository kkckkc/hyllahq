import { expect, type Page, test } from '@playwright/test';

const SAMPLE = ['SKU,Title,Colour,Note', 'A-1,Runner,Red,first', 'A-2,Walker,Blue,second'].join(
  '\n'
);

/**
 * Goes to the review of a suggestion in a new workspace. The model is a stub (see
 * support/modelStub.mjs) that always suggests the same.
 */
const reviewSuggestion = async (page: Page, workspace: string) => {
  const created = await page.request.post('/api/workspaces', {
    data: { id: workspace, name: workspace }
  });
  expect(created.ok()).toBe(true);
  await page.goto(`/${workspace}/entity-types`);
  await page.getByRole('link', { name: 'Suggest model…' }).click();
  await page.getByLabel('Sample file').setInputFiles({
    name: 'articles.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(SAMPLE)
  });
  await page.getByRole('button', { name: 'Suggest model' }).click();
  await expect(page.getByRole('heading', { name: 'Review the suggestion' })).toBeVisible();

  /** The codes of what the workspace has */
  return async (path: string) =>
    (
      (await (await page.request.get(`/api/workspaces/${workspace}/${path}`)).json()) as {
        code: string;
      }[]
    ).map(item => item.code);
};

test('suggests a model from a file, and creates what is kept of it', async ({ page }) => {
  const codes = await reviewSuggestion(page, 'suggested-model');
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

test('requires a new preview when the suggestion changes while one is pending', async ({
  page
}) => {
  const codes = await reviewSuggestion(page, 'suggested-model-changed');
  const previewButton = page.getByRole('button', { name: 'Preview changes' });
  const createButton = page.getByRole('button', { name: 'Create model' });
  const preview = page.getByRole('region', { name: 'Preview' });
  const release = Promise.withResolvers<void>();
  await page.route(
    '**/model-proposals/preview',
    async route => {
      await release.promise;
      await route.continue();
    },
    { times: 1 }
  );
  const outdated = page.waitForResponse('**/model-proposals/preview');

  try {
    await Promise.all([page.waitForRequest('**/model-proposals/preview'), previewButton.click()]);
    const code = page.getByRole('textbox', { name: 'Code of E2E title' });
    await code.fill('e2e_heading');
    await code.blur();
    await expect(previewButton).toBeEnabled();
  } finally {
    release.resolve();
  }
  const response = await outdated;
  expect(response.ok()).toBe(true);
  await response.finished();
  // Gives the page the time to show the response, if it were to
  await page.evaluate(
    () =>
      new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))
      )
  );
  await expect(preview).toHaveCount(0);
  await expect(createButton).toHaveCount(0);

  await previewButton.click();
  await expect(preview.getByText('e2e_heading')).toBeVisible();
  await createButton.click();
  await expect(page.getByText('The model was created.')).toBeVisible();
  const attributes = await codes('attributes');
  expect(attributes).toContain('e2e_heading');
  expect(attributes).not.toContain('e2e_title');
});
