import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

const send = async (page: Page, method: 'post' | 'put', path: string, data: unknown) => {
  const response = await page.request[method](`${base}/${path}`, { data });
  await expect(response).toBeOK();
  return (await response.json()) as { id: string };
};

test('names records by the chosen title attribute', async ({ page }) => {
  const unique = Date.now();
  const group = await send(page, 'post', 'attribute-groups', {
    code: `titled_${unique}`,
    label: 'Titled'
  });
  const attribute = async (code: string, extra: Record<string, unknown> = {}) =>
    (
      await send(page, 'post', 'attributes', {
        code: `${code}_${unique}`,
        label: `Titled ${code}`,
        type: 'text',
        config: {},
        group_ids: [group.id],
        ...extra
      })
    ).id;
  const number = await attribute('number', { key_attribute: true });
  const name = await attribute('name');
  await attribute('weight', { type: 'number' });
  const type = await send(page, 'post', 'entity-types', {
    code: `titled_${unique}`,
    label: 'Titled item',
    base_group_ids: [group.id]
  });
  const record = await send(page, 'post', 'entities', { entity_type_id: type.id });
  const value = (id: string, text: string) =>
    send(page, 'put', `entities/${record.id}/values/${id}/*/*/*`, { value: text });
  await value(number, `LC-${unique}`);
  await value(name, `Lounge chair ${unique}`);

  await page.goto(`/default/catalog/${type.id}`);
  await expect(page.getByRole('link', { name: `LC-${unique}` })).toBeVisible();

  await page.goto(`/default/entity-types/${type.id}`);
  const choice = page.getByRole('combobox', { name: 'Title attribute' });
  await expect(choice).toContainText('Automatic');
  await choice.click();
  await expect(page.getByRole('option', { name: 'Titled weight' })).toHaveCount(0);
  await page.getByRole('option', { name: 'Titled name' }).click();
  // Part of the draft until the entity type is saved
  const saved = page.waitForResponse(response =>
    response.url().endsWith('/entity-types/save-draft')
  );
  await page.getByRole('button', { name: 'Save entity type' }).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(choice).toContainText('Titled name');

  await page.goto(`/default/catalog/${type.id}`);
  const link = page.getByRole('link', { name: `Lounge chair ${unique}` });
  await expect(link).toBeVisible();

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox', { name: 'Search' }).fill(`LC-${unique}`);
  await expect(
    palette.getByRole('option', { name: new RegExp(`Lounge chair ${unique}`) })
  ).toBeVisible();
  await page.keyboard.press('Escape');

  await link.click();
  await expect(page.getByRole('heading', { name: `Lounge chair ${unique}` })).toBeVisible();
});
