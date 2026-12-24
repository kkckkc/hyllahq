import { expect, test } from '@playwright/test';

test('shows the variant grid and inspects a variant', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: 'Merino Crew Sweater', exact: true }).click();
  await page.getByRole('link', { name: /^Variants/ }).click();

  // The tiles count the offered combinations, and filter the grid
  await expect(page.getByRole('button', { name: /offered combinations/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^\d+ exist$/ })).toBeVisible();
  await expect(page.getByText('Overrides', { exact: true })).toBeVisible();

  // Selecting a row shows what it holds in the inspector, and the link opens the record
  const inspector = page.getByRole('complementary', { name: 'Selected variant' });
  await page
    .getByRole('button', { name: /^Expand/ })
    .first()
    .click();
  await expect(inspector.getByText('Values on this level')).toBeVisible();
  await expect(inspector.getByRole('link', { name: /^Open / })).toBeVisible();

  // Collapsing everything leaves the levels below the model closed
  await page.getByRole('button', { name: 'Collapse all' }).click();
  await expect(page.getByRole('button', { name: /^Expand / }).first()).toBeVisible();
});

test('shows how values resolve per level, and resets an override', async ({ page }) => {
  const api = '/api/workspaces/default';
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  const product = page.getByRole('link', { name: 'Merino Crew Sweater', exact: true });
  const href = (await product.getAttribute('href'))!;
  const rootId = href.split('/').at(-1)!;
  const sections = page.getByRole('navigation', { name: 'Record sections' });

  // The root has nothing to inherit
  await page.goto(href);
  await expect(sections.getByRole('link', { name: /^Variants/ })).toBeVisible();
  await expect(sections.getByRole('link', { name: 'Inheritance' })).toHaveCount(0);

  const tree = (await (await page.request.get(`${api}/entities/${rootId}/tree`)).json()) as {
    items: { id: string; level: number }[];
  };
  const variant = tree.items.findLast(item => item.level === 2)!;
  const attributes = (await (await page.request.get(`${api}/attributes`)).json()) as {
    id: string;
    code: string;
  }[];
  const attribute = attributes.find(item => item.code === 'short_description')!;
  const value = `${api}/entities/${variant.id}/values/${attribute.id}/en/*/*`;
  try {
    const written = await page.request.put(value, { data: { value: 'Only for this size' } });
    expect(written.ok()).toBe(true);

    await page.goto(`${href.replace(rootId, variant.id)}?locale=en&channel=*`);
    await sections.getByRole('link', { name: 'Inheritance' }).click();
    const table = page.getByRole('region', { name: 'Inheritance' });
    const row = table.getByRole('row', { name: /^Short description/ });
    await expect(table.getByText('Defined on Model')).toBeVisible();
    await expect(row.getByText('Only for this size')).toBeVisible();
    await expect(row.getByText('replaces Merino Crew Sweater by Nordkap')).toBeVisible();

    // Only what overrides or lacks a value
    await expect(table.getByRole('row', { name: /^Brand/ })).toBeVisible();
    await page.getByRole('switch', { name: 'Only overrides and gaps' }).click();
    await expect(table.getByRole('row', { name: /^Brand/ })).toHaveCount(0);
    await row.getByRole('button', { name: /^Short description/ }).click();

    // A reset waits for the record to be saved, and can be taken back until then
    const panel = page.getByRole('complementary', { name: 'How the value resolves' });
    const reset = panel.getByRole('button', { name: 'Reset to inherited' });
    await reset.click();
    await expect(page.getByText('1 unsaved change')).toBeVisible();
    await panel.getByRole('button', { name: 'Keep override' }).click();
    await expect(page.getByText('No unsaved changes')).toBeVisible();
    await reset.click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('No unsaved changes')).toBeVisible();
    await page.getByRole('switch', { name: 'Only overrides and gaps' }).click();
    await expect(row.getByText('Only for this size')).toHaveCount(0);

    // The editor opens on the level that defines the attribute
    await row.getByRole('button', { name: /^Short description/ }).click();
    await panel.getByRole('button', { name: /^Open the editor on/ }).click();
    await expect(page).toHaveURL(new RegExp(`${rootId}\\?.*attribute=${attribute.id}`));
  } finally {
    await page.request.delete(value);
  }
});

test('leaves out an override that is reviewed, until it changes', async ({ page }) => {
  const api = '/api/workspaces/default';
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  const product = page.getByRole('link', { name: 'Merino Crew Sweater', exact: true });
  const href = (await product.getAttribute('href'))!;
  const rootId = href.split('/').at(-1)!;
  const tree = (await (await page.request.get(`${api}/entities/${rootId}/tree`)).json()) as {
    items: { id: string; level: number }[];
  };
  const variant = tree.items.findLast(item => item.level === 2)!;
  const attributes = (await (await page.request.get(`${api}/attributes`)).json()) as {
    id: string;
    code: string;
  }[];
  const attribute = attributes.find(item => item.code === 'short_description')!;
  const value = `${api}/entities/${variant.id}/values/${attribute.id}/en/*/*`;
  const write = async (text: string) =>
    expect((await page.request.put(value, { data: { value: text } })).ok()).toBe(true);
  try {
    await write('Only for this size');
    const url = `${href.replace(rootId, variant.id)}?tab=inheritance&locale=en&channel=*`;
    await page.goto(url);
    const row = page
      .getByRole('region', { name: 'Inheritance' })
      .getByRole('row', { name: /^Short description/ });
    const panel = page.getByRole('complementary', { name: 'How the value resolves' });
    await row.getByRole('button', { name: /^Short description/ }).click();
    await panel.getByRole('button', { name: 'Mark as reviewed' }).click();
    await expect(panel.getByText(/^Reviewed by /)).toBeVisible();
    await expect(row.getByText('Reviewed', { exact: true })).toBeVisible();

    await page.getByRole('switch', { name: 'Only overrides and gaps' }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('switch', { name: 'Show reviewed' }).click();
    await expect(row).toBeVisible();

    // The counts of the Variants tab leave it out as well
    await page
      .getByRole('navigation', { name: 'Record sections' })
      .getByRole('link', { name: /^Variants/ })
      .click();
    const tile = page.getByRole('button', { name: /with overrides$/ });
    const count = async () => Number.parseInt((await tile.textContent())!, 10);
    await expect(tile).toBeVisible();
    const unreviewed = await count();
    await page.getByRole('switch', { name: 'Show reviewed overrides' }).click();
    expect(await count()).toBe(unreviewed + 1);

    await write('Changed for this size');
    await page.goto(url);
    await page.getByRole('switch', { name: 'Only overrides and gaps' }).click();
    await expect(row.getByText('Changed for this size')).toBeVisible();
    await expect(row.getByText('Reviewed', { exact: true })).toHaveCount(0);
  } finally {
    await page.request.delete(value);
  }
});

test('points out a required value nobody has set, and opens where to set it', async ({ page }) => {
  const api = '/api/workspaces/default';
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  const product = page.getByRole('link', { name: 'Merino Crew Sweater', exact: true });
  const href = (await product.getAttribute('href'))!;
  const rootId = href.split('/').at(-1)!;
  const tree = (await (await page.request.get(`${api}/entities/${rootId}/tree`)).json()) as {
    items: { id: string; level: number }[];
  };
  const variant = tree.items.find(item => item.level === 2)!;
  const attributes = (await (await page.request.get(`${api}/attributes`)).json()) as {
    id: string;
    code: string;
  }[];
  const brand = attributes.find(item => item.code === 'brand')!;
  const value = `${api}/entities/${rootId}/values/${brand.id}/*/*/*`;
  const before = (await (await page.request.get(value)).json()) as { value: string };
  try {
    expect((await page.request.delete(value)).ok()).toBe(true);
    await page.goto(`${href.replace(rootId, variant.id)}?tab=inheritance&locale=en&channel=web`);
    const row = page
      .getByRole('region', { name: 'Inheritance' })
      .getByRole('row', { name: /^Brand/ });
    await expect(row.getByText('Missing')).toHaveCount(3);
    await row.getByRole('button', { name: 'Brand' }).click();
    await page.getByRole('button', { name: 'Set the value on Merino Crew Sweater' }).click();
    await expect(page).toHaveURL(new RegExp(`${rootId}\\?.*attribute=${brand.id}`));
    await expect(page.getByRole('textbox', { name: 'Brand' })).toBeInViewport();
  } finally {
    await page.request.put(value, { data: { value: before.value } });
  }
});
