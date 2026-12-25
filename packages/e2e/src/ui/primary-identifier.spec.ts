import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

const send = async (page: Page, method: 'post' | 'put', path: string, data: unknown) => {
  const response = await page.request[method](`${base}/${path}`, { data });
  await expect(response).toBeOK();
  return (await response.json()) as { id: string };
};

test('shows the chosen identifier instead of the id', async ({ page }) => {
  const unique = Date.now();
  const group = await send(page, 'post', 'attribute-groups', {
    code: `identified_${unique}`,
    label: 'Identified'
  });
  const attribute = async (code: string, extra: Record<string, unknown> = {}) =>
    (
      await send(page, 'post', 'attributes', {
        code: `${code}_${unique}`,
        label: `Article ${code}`,
        type: 'text',
        config: {},
        group_ids: [group.id],
        ...extra
      })
    ).id;
  const title = await attribute('title', { key_attribute: true });
  const sku = await attribute('number', { config: { unique: true } });
  const type = await send(page, 'post', 'entity-types', {
    code: `identified_${unique}`,
    label: 'Identified item',
    base_group_ids: [group.id]
  });
  const record = await send(page, 'post', 'entities', { entity_type_id: type.id });
  const name = `Lounge chair ${unique}`;
  await send(page, 'put', `entities/${record.id}/values/${title}/*/*/*`, { value: name });
  await send(page, 'put', `entities/${record.id}/values/${sku}/*/*/*`, { value: `LC-${unique}` });

  await page.goto(`/default/catalog/${type.id}`);
  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toContainText(record.id);

  await page.goto(`/default/entity-types/${type.id}`);
  const choice = page.getByRole('combobox', { name: 'Primary identifier' });
  await expect(choice).toContainText('None (show the id)');
  await choice.click();
  // Only what can identify a record is offered
  await expect(page.getByRole('option', { name: 'Article title (attribute)' })).toHaveCount(0);
  await page.getByRole('option', { name: 'Article number (attribute)' }).click();
  // Part of the draft until the entity type is saved
  const saved = page.waitForResponse(response =>
    response.url().endsWith('/entity-types/save-draft')
  );
  await page.getByRole('button', { name: 'Save entity type' }).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(choice).toContainText('Article number (attribute)');

  await page.goto(`/default/catalog/${type.id}`);
  await expect(row).toContainText(`LC-${unique}`);
  await expect(row).not.toContainText(record.id);

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('combobox', { name: 'Search' }).fill(name);
  await expect(palette.getByRole('option', { name: new RegExp(`LC-${unique}`) })).toBeVisible();
  await page.keyboard.press('Escape');

  await row.getByRole('link', { name }).click();
  // The id stays available as a tooltip
  await expect(page.getByTitle(record.id)).toHaveText(`LC-${unique}`);
  // A new value shows once it is saved
  await page.getByRole('textbox', { name: 'Article number' }).fill(`LD-${unique}`);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTitle(record.id)).toHaveText(`LD-${unique}`);
});
