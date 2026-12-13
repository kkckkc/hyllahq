import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

const send = async (page: Page, method: 'post' | 'put', path: string, data: unknown) => {
  const response = await page.request[method](`${base}/${path}`, { data });
  await expect(response).toBeOK();
  return (await response.json()) as { id: string; default_family_id: string };
};

const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const field = (page: Page) => palette(page).getByRole('combobox', { name: 'Search' });
const option = (page: Page, name: RegExp) => palette(page).getByRole('option', { name });
const searchButton = (page: Page) => page.getByRole('button', { name: /^Search records, views/ });

// The browser identifies as Windows, so the shortcut is Ctrl+K whatever runs the test
const openWithShortcut = async (page: Page) => {
  // The shortcut is listened for once the app has rendered
  await expect(searchButton(page)).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(field(page)).toBeFocused();
};

test('finds a variant by its SKU and opens it from the keyboard', async ({ page }) => {
  const group = await send(page, 'post', 'attribute-groups', {
    code: 'palette',
    label: 'Palette'
  });
  const attribute = async (code: string, extra: Record<string, unknown> = {}) =>
    (
      await send(page, 'post', 'attributes', {
        code: `palette_${code}`,
        label: `Palette ${code}`,
        type: 'text',
        config: {},
        group_ids: [group.id],
        ...extra
      })
    ).id;
  const colour = await attribute('colour');
  const sku = await attribute('sku', { overridable: true });
  const title = await attribute('title', { key_attribute: true });
  const type = await send(page, 'post', 'entity-types', {
    code: 'palette_item',
    label: 'Palette item',
    base_group_ids: [group.id]
  });
  const definition = await send(
    page,
    'post',
    `families/${type.default_family_id}/variant-definitions`,
    { code: 'colour', label: 'Colour', levels: [{ axes: [colour], attributes: [] }] }
  );
  const root = await send(page, 'post', 'entities', {
    entity_type_id: type.id,
    variant_definition_id: definition.id
  });
  const variant = await send(page, 'post', 'entities', {
    entity_type_id: type.id,
    parent_id: root.id,
    axis_values: { [colour]: 'Red' }
  });
  await send(page, 'put', `entities/${root.id}/values/${title}/*/*`, { value: 'Palette jacket' });
  await send(page, 'put', `entities/${variant.id}/values/${sku}/*/*`, { value: 'PAL-7781-RED' });

  await page.goto('/default/settings/locales');
  await openWithShortcut(page);
  await field(page).fill('pal-7781');
  await expect(option(page, /Palette jacket.*PAL-7781-RED/)).toHaveAttribute('data-highlighted');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/default/catalog/${type.id}/${variant.id}`));
  await expect(palette(page)).toBeHidden();
});

test('opens pages, and only actions after >', async ({ page }) => {
  await page.goto('/default');
  await searchButton(page).click();
  await field(page).fill('audit');
  await expect(option(page, /Settings › Audit log/)).toBeVisible();

  await field(page).fill('> attribute');
  await expect(option(page, /New attribute/)).toBeVisible();
  await expect(palette(page).getByRole('option')).toHaveCount(1);

  await page.keyboard.press('Escape');
  await expect(palette(page)).toBeHidden();
  await expect(searchButton(page)).toBeFocused();

  // Starts empty again
  await openWithShortcut(page);
  await expect(field(page)).toHaveValue('');
  await field(page).fill('completeness');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/default\/completeness$/);
});

test('moves with the arrow keys and opens a saved view', async ({ page }) => {
  const types = await page.request.get(`${base}/entity-types`);
  const product = ((await types.json()) as { id: string; code: string }[]).find(
    type => type.code === 'product'
  )!;
  for (const name of ['Palette view one', 'Palette view two']) {
    await send(page, 'post', 'saved-views', {
      name,
      entity_type_id: product.id,
      query: { status: 'active' }
    });
  }

  await page.goto('/default');
  await openWithShortcut(page);
  await field(page).fill('palette view');
  await expect(option(page, /Palette view one/)).toHaveAttribute('data-highlighted');
  await page.keyboard.press('ArrowDown');
  await expect(option(page, /Palette view two/)).toHaveAttribute('data-highlighted');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/default/catalog/${product.id}\\?.*view=`));
});

test('offers a viewer no actions that edit', async ({ page, browser }) => {
  const username = `palette-viewer-${Date.now()}`;
  const password = 'orange-kettle-42';
  const created = await page.request.post('/api/users', {
    data: { username, display_name: 'Palette viewer', password }
  });
  await expect(created).toBeOK();
  const { id } = (await created.json()) as { id: string };
  await expect(
    await page.request.put(`${base}/members/${id}`, { data: { roles: ['viewer'] } })
  ).toBeOK();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const viewer = await context.newPage();
  await viewer.goto('/login');
  await viewer.getByLabel('Username or email').fill(username);
  await viewer.getByLabel('Password', { exact: true }).fill(password);
  await viewer.getByRole('button', { name: 'Sign in' }).click();
  await expect(viewer).toHaveURL(/\/default$/);

  await openWithShortcut(viewer);
  await expect(option(viewer, /Sign out/)).toBeVisible();
  await expect(option(viewer, /^>\s*(New|Bulk edit)|New product|Bulk edit/)).toHaveCount(0);
  await expect(option(viewer, /Import$|Members|Audit log/)).toHaveCount(0);
  await context.close();
});
