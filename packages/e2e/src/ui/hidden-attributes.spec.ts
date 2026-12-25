import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

const post = async (page: Page, path: string, data: unknown) => {
  const response = await page.request.post(`${base}/${path}`, { data });
  await expect(response).toBeOK();
  return (await response.json()) as { id: string };
};

test('hides an attribute of a group for an entity type and shows it again', async ({ page }) => {
  const unique = Date.now();
  const group = await post(page, 'attribute-groups', { code: `hide_${unique}`, label: 'Hiding' });
  const attribute = (code: string) =>
    post(page, 'attributes', {
      code: `hide_${code}_${unique}`,
      label: `Hiding ${code}`,
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
  await attribute('kept');
  await attribute('gone');
  const type = await post(page, 'entity-types', {
    code: `hide_${unique}`,
    label: 'Hiding item',
    base_group_ids: [group.id]
  });
  const record = await post(page, 'entities', { entity_type_id: type.id });

  const shown = page.getByRole('checkbox', { name: 'Hiding gone is shown' });
  const toggle = async () => {
    await page.goto(`/default/entity-types/${type.id}`);
    await page.getByRole('tab', { name: 'Attributes' }).click();
    await shown.click();
    const saved = page.waitForResponse(response =>
      response.url().endsWith('/entity-types/save-draft')
    );
    await page.getByRole('button', { name: 'Save entity type' }).click();
    expect((await saved).ok()).toBe(true);
  };
  const openRecord = async () => {
    await page.goto(`/default/catalog/${type.id}/${record.id}`);
    await expect(page.getByText('Hiding kept').first()).toBeVisible();
  };

  await toggle();
  await expect(shown).not.toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: /Hiding gone is required/ }).first()
  ).toBeDisabled();
  await openRecord();
  await expect(page.getByText('Hiding gone')).toHaveCount(0);

  await toggle();
  await expect(shown).toBeChecked();
  await openRecord();
  await expect(page.getByText('Hiding gone').first()).toBeVisible();
});
