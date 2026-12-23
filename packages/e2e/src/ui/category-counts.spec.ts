import { expect, test } from '@playwright/test';

test('counts the records of a category tree and opens those in no category', async ({ page }) => {
  const base = '/api/workspaces/default';
  const get = async <T>(path: string) =>
    (await (await page.request.get(`${base}/${path}`)).json()) as T;
  const types = await get<{ id: string; code: string }[]>('entity-types');
  const product = types.find(type => type.code === 'product')!.id;
  const brand = types.find(type => type.code === 'brand')!.id;
  const created = await page.request.post(`${base}/entities`, {
    data: { entity_type_id: product }
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = (await created.json()) as { id: string };

  const tree = page.getByRole('navigation', { name: 'Categories' });
  const uncategorized = tree.getByRole('link', { name: 'Uncategorised' });
  const figure = async () =>
    Number((await uncategorized.locator('xpath=following-sibling::span').innerText()).trim());

  await page.goto('/default/category-trees/master');
  await expect(uncategorized).toBeVisible();
  const before = await figure();
  expect(before).toBeGreaterThan(0);
  await uncategorized.click();
  await expect(page).toHaveURL(/uncategorized=master/);
  await expect(page.getByRole('button', { name: /Uncategorised in/ })).toBeVisible();
  const { total } = await get<{ total: number }>(
    `entities/search?entity_type_id=${product}&uncategorized_tree=master`
  );
  expect(total).toBe(before);

  // Placed in a category, it leaves the entry and counts in the category, which links to it
  const [category] = await get<{ id: string }[]>('category-trees/master/categories');
  const placed = await page.request.post(`${base}/entities/${id}/categories`, {
    data: { category_id: category!.id }
  });
  expect(placed.ok(), await placed.text()).toBe(true);
  await page.goto(`/default/category-trees/master/${category!.id}`);
  await expect(uncategorized).toBeVisible();
  expect(await figure()).toBe(before - 1);
  await page.getByRole('button', { name: /^Open \d+ products?$/ }).click();
  await expect(page).toHaveURL(/categories=/);

  // The type cannot stop being categorised while records are placed
  await page.goto(`/default/entity-types/${product}`);
  await page.getByRole('checkbox', { name: 'Can be categorised' }).click();
  await page.getByRole('button', { name: 'Save entity type' }).click();
  await expect(page.getByRole('alert')).toContainText('still placed in categories');

  const brands = await get<{ items: { entity: { id: string } }[] }>(
    `entities/search?entity_type_id=${brand}`
  );
  await page.goto(`/default/catalog/${brand}/${brands.items[0]!.entity.id}?tab=classification`);
  await expect(page.getByRole('heading', { name: 'Identifiers' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Categories' })).toHaveCount(0);
});
