import { expect, test } from '@playwright/test';

// Creates its own records and category, so the seeded ones stay as they are
test('pins, excludes and restores products on a smart category', async ({ page }) => {
  const unique = Date.now();
  const base = '/api/workspaces/default';
  const tree = `smart_${unique}`;
  const label = `Smart ${unique}`;
  const matching = `Match ${unique}`;
  const other = `Other ${unique}`;

  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}${path}`, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };

  const create = async (name: string) => {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Create record' }).click();
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    const [entityTypeId, id] = new URL(page.url()).pathname.split('/').slice(-2);
    return { entityTypeId: entityTypeId!, id: id!, url: page.url() };
  };
  const { entityTypeId } = await create(matching);
  const pinned = await create(other);

  await post('/category-trees', { code: tree, label: tree, kind: 'channel' });
  const category = await post(`/category-trees/${tree}/categories`, {
    code: 'smart',
    label,
    rule: { entity_type_id: entityTypeId, q: matching }
  });
  const workspacePath = new URL(pinned.url).pathname.split('/')[1];
  const categoryPath = `/${workspacePath}/category-trees/${tree}/${category.id}`;
  await page.goto(categoryPath);
  const products = page.getByRole('region', { name: 'Products' });
  const row = (name: string) => products.getByRole('row').filter({ hasText: name });
  await expect(row(matching)).toContainText('By rule');

  // One that does not match is pinned
  await products.getByRole('button', { name: 'Add products' }).click();
  const dialog = page.getByRole('dialog', { name: `Add products to ${label}` });
  await dialog.getByRole('searchbox', { name: 'Find products' }).fill(other);
  await dialog.getByRole('checkbox', { name: other }).click();
  await dialog.getByRole('button', { name: 'Add 1 product' }).click();
  await expect(dialog).toBeHidden();
  await expect(row(other)).toContainText('Pinned');

  // One that matches is excluded, and can be restored
  await products.getByRole('button', { name: `Exclude ${matching}` }).click();
  await expect(row(matching)).toBeHidden();
  await products.getByRole('tab', { name: 'Excluded (1)' }).click();
  await expect(row(matching)).toContainText('Excluded');
  await products.getByRole('button', { name: `Restore ${matching}` }).click();
  await expect(products.getByText('No products are excluded.')).toBeVisible();
  await products.getByRole('tab', { name: 'In the category (2)' }).click();
  await expect(row(matching)).toContainText('By rule');

  // The pin survives other criteria, here ones that match the record as well
  const updated = await page.request.patch(`${base}/categories/${category.id}`, {
    data: { rule: { entity_type_id: entityTypeId, q: `${unique}` } }
  });
  expect(updated.ok()).toBe(true);

  // The record shows the same, and can be excluded and restored there
  await page.goto(`${pinned.url}?tab=classification`);
  await expect(page.getByText('Pinned', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`^Remove.*${label}`) }).click();
  await expect(page.getByText('Excluded from', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Restore ${label}`, exact: true }).click();
  await expect(page.getByText('By rule', { exact: true })).toBeVisible();
  await expect(page.getByText('Excluded from', { exact: true })).toBeHidden();
});
