import { expect, type Locator, test } from '@playwright/test';

const base = '/api/workspaces/default';

/** Drags a row to a share of the height of another, from 0 at its top to 1 at its bottom. */
const drag = async (from: Locator, to: Locator, share: number) => {
  const { width, height } = (await to.boundingBox())!;
  await from.dragTo(to, { targetPosition: { x: width / 2, y: height * share } });
};

test('reorders and moves categories by dragging and by keyboard', async ({ page, browser }) => {
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`${base}/category-trees${path}`, { data });
    expect(response.status()).toBe(201);
    return (await response.json()) as { id: string };
  };
  await post('', { code: 'order_test', label: 'Order test' });
  for (const label of ['Apples', 'Bread', 'Cheese']) {
    await post('/order_test/categories', { code: label.toLowerCase(), label });
  }
  const saved = async () => {
    const categories = (await (
      await page.request.get(`${base}/category-trees/order_test/categories`)
    ).json()) as { id: string; label: string; parent_id: string | null }[];
    const label = (id: string | null) => categories.find(item => item.id === id)?.label;
    return categories.map(item => [label(item.parent_id), item.label].filter(Boolean).join('/'));
  };

  await page.goto('/default/category-trees');
  await expect(page.getByRole('button', { name: 'New tree' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Category tree' }).click();
  await page.getByRole('option', { name: 'Order test' }).click();
  await expect(page).toHaveURL(/category-trees\/order_test$/);
  const sidebar = page.getByRole('navigation', { name: 'Categories' });
  const link = (name: string) => sidebar.getByRole('link', { name, exact: true });
  const links = sidebar.locator('[data-category] a');
  await expect(links).toHaveText(['Apples', 'Bread', 'Cheese']);

  await drag(link('Cheese'), link('Apples'), 0.1);
  await expect(links).toHaveText(['Cheese', 'Apples', 'Bread']);
  await expect.poll(saved).toEqual(['Cheese', 'Apples', 'Bread']);

  await drag(link('Bread'), link('Cheese'), 0.5);
  await expect(links).toHaveText(['Cheese', 'Bread', 'Apples']);
  await expect
    .poll(async () => (await saved()).sort())
    .toEqual(['Apples', 'Cheese', 'Cheese/Bread']);

  // Out to after its parent, then down past the last one, faster than it is saved
  await link('Bread').focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(links).toHaveText(['Cheese', 'Apples', 'Bread']);
  await expect(link('Bread')).toBeFocused();
  await expect(sidebar.getByText('Bread moved to place 3 of 3 at the top level.')).toBeAttached();
  await expect.poll(saved).toEqual(['Cheese', 'Apples', 'Bread']);
  await page.keyboard.press('Alt+ArrowRight');
  await expect
    .poll(async () => (await saved()).sort())
    .toEqual(['Apples', 'Apples/Bread', 'Cheese']);
  await page.reload();
  await expect(links).toHaveText(['Cheese', 'Apples', 'Bread']);

  // Someone who may only read sees the same order and cannot change it
  const username = `reader-${Date.now()}`;
  const password = 'correct horse battery';
  const user = await page.request.post('/api/users', {
    data: { username, display_name: username, password }
  });
  await expect(user).toBeOK();
  const { id } = (await user.json()) as { id: string };
  await expect(
    await page.request.put(`${base}/members/${id}`, { data: { roles: ['viewer'] } })
  ).toBeOK();
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const reader = await context.newPage();
  await expect(
    await reader.request.post('/api/auth/login', { data: { username, password } })
  ).toBeOK();
  await reader.goto('/default/category-trees/order_test');
  await expect(reader.locator('[data-category] a')).toHaveText(['Cheese', 'Apples', 'Bread']);
  await expect(reader.locator('[draggable="true"]')).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'New tree' })).toHaveCount(0);
  await reader.locator('[data-category] a').last().focus();
  await reader.keyboard.press('Alt+ArrowUp');
  await expect(reader.locator('[data-category] a')).toHaveText(['Cheese', 'Apples', 'Bread']);
  await context.close();
});
