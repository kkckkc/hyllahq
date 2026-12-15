import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
});

test('lists the seeded products', async ({ page }) => {
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Previous', exact: true })).toBeEnabled();
});

test('searches records', async ({ page }) => {
  await page.getByLabel('Search records').fill('Merino');
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
});

test('filters on status', async ({ page }) => {
  await page
    .getByRole('tablist', { name: 'Status' })
    .getByRole('tab', { name: /archived/i })
    .click();
  await expect(page.getByRole('link', { name: 'Canvas Tote Bag 2023' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
});

test('narrows the list by facets and keeps them in a saved view', async ({ page }) => {
  const filters = page.getByRole('region', { name: 'Filters' });
  // Attributes are added to the panel from a list
  await filters.getByRole('button', { name: /Add filter on any attribute/ }).click();
  await page
    .getByRole('region', { name: 'Add filter' })
    .getByRole('button', { name: /^Colour/ })
    .click();
  // Counts records, so a colour of a variant counts its product once
  await filters.getByText('Colour', { exact: true }).click();
  await expect(filters.getByRole('checkbox', { name: 'Red' })).toBeVisible();
  await filters.getByRole('checkbox', { name: 'Red' }).click();
  await expect(page.getByRole('link', { name: 'Merino Crew Sweater' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);
  await expect(page.getByText('1-1 of 1', { exact: true })).toBeVisible();
  // The other colours stay choosable
  await expect(filters.getByRole('checkbox', { name: 'Blue' })).toBeVisible();

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Save view' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('Red things');
  await dialog.getByRole('button', { name: /save|create/i }).click();
  await page
    .getByRole('region', { name: 'Filters' })
    .getByRole('button', { name: 'Clear all' })
    .click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await page.getByRole('button', { name: /^Red things/ }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Remove filter Colour: Red' }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
});

test('hides the filters into a button and shows them again', async ({ page }) => {
  const filters = page.getByRole('region', { name: 'Filters' });
  await expect(filters).toBeVisible();
  await filters.getByRole('button', { name: 'Hide filters' }).click();
  await expect(filters).toHaveCount(0);
  await page.getByRole('button', { name: 'Filters' }).click();
  await expect(filters).toBeVisible();
});

test('only shows facets for attributes in use by the entity type families', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Brand', exact: true })
    .click();
  const filters = page.getByRole('region', { name: 'Filters' });
  await expect(filters.getByText('Category', { exact: true })).toBeVisible();
  await filters.getByRole('button', { name: /Add filter on any attribute/ }).click();
  const candidates = page.getByRole('region', { name: 'Add filter' });
  await expect(candidates.getByRole('button', { name: /^Colour/ })).toHaveCount(0);
  await expect(candidates.getByRole('button', { name: /^Size/ })).toHaveCount(0);
});

test('previews bulk find and replace with the selected channel scope', async ({ page }) => {
  const base = '/api/workspaces/default';
  await expect(page).toHaveURL(/\/catalog\/[^/]+$/);
  const entityTypeId = new URL(page.url()).pathname.split('/').at(-1);
  const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
    code: string;
    id: string;
  }[];
  const name = attributes.find(attribute => attribute.code === 'name')!;
  const description = attributes.find(attribute => attribute.code === 'short_description')!;
  const title = 'Channel scope fixture';
  const created = await page.request.post(`${base}/entities`, {
    data: {
      entity_type_id: entityTypeId,
      values: [
        { attribute_id: name.id, locale: 'en', channel: '*', value: title },
        ...['*', 'web', 'print'].map(channel => ({
          attribute_id: description.id,
          locale: 'en',
          channel,
          value: 'Old description'
        }))
      ]
    }
  });
  expect(created.ok()).toBe(true);
  const { id } = (await created.json()) as { id: string };

  try {
    await page.getByLabel('Search records').fill(title);
    await page.getByRole('checkbox', { name: `Select ${title}`, exact: true }).click();
    await page.getByRole('button', { name: 'Bulk action' }).click();
    const dialog = page.getByRole('dialog', { name: 'Bulk action' });
    await dialog.getByRole('button', { name: 'Find & replace' }).click();
    await dialog.getByRole('textbox', { name: 'Find', exact: true }).fill('Old');

    const channel = dialog.getByRole('combobox', { name: 'Channel' });
    const previewChannels = async () => {
      const response = page.waitForResponse('**/bulk-actions/preview');
      await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
      const preview = await response;
      expect(preview.ok()).toBe(true);
      const { samples } = (await preview.json()) as { samples: { channel: string }[] };
      return samples.map(sample => sample.channel).sort();
    };

    await expect(channel).toHaveText('All channels');
    expect(await previewChannels()).toEqual(['*', 'print', 'web']);

    await channel.click();
    await page.getByRole('option', { name: 'Not channel specific' }).click();
    await expect(channel).toHaveText('Not channel specific');
    expect(await previewChannels()).toEqual(['*']);

    await channel.click();
    await page.getByRole('option', { name: 'Web shop' }).click();
    await expect(channel).toHaveText('Web shop');
    expect(await previewChannels()).toEqual(['web']);
  } finally {
    expect((await page.request.delete(`${base}/entities/${id}`)).ok()).toBe(true);
  }
});

test('starts bulk find and replace with the grid channel', async ({ page }) => {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Bulk edit', exact: true }).click();
  const gridChannel = page.getByRole('combobox', { name: 'Channel' });
  const dialog = page.getByRole('dialog', { name: 'Bulk action' });
  const openFindReplace = async () => {
    await page.getByRole('button', { name: 'Bulk action', exact: true }).click();
    await dialog.getByRole('button', { name: 'Find & replace' }).click();
  };

  await openFindReplace();
  await expect(dialog.getByRole('combobox', { name: 'Channel' })).toHaveText('All channels');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await gridChannel.click();
  await page.getByRole('option', { name: 'Web shop' }).click();
  await openFindReplace();
  await expect(dialog.getByRole('combobox', { name: 'Channel' })).toHaveText('Web shop');
});
