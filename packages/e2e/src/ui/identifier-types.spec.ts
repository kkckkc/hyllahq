import { expect, test } from '@playwright/test';

test('defines an identifier type, uses it on a record and keeps it while in use', async ({
  page
}) => {
  const unique = Date.now();
  const code = `plu_${unique}`;
  const base = '/api/workspaces/default';
  const types = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    code: string;
  }[];
  const product = types.find(type => type.code === 'product')!;
  const created = await page.request.post(`${base}/entities`, {
    data: { entity_type_id: product.id }
  });
  const { id } = (await created.json()) as { id: string };

  await page.goto(`/default/entity-types/${product.id}`);
  await page.getByRole('button', { name: 'Add identifier type' }).click();
  const dialog = page.getByRole('dialog', { name: 'New identifier type' });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(`PLU ${unique}`);
  await expect(dialog.getByRole('textbox', { name: 'Code' })).toHaveValue(code);
  await dialog.getByRole('combobox', { name: 'Format' }).click();
  await page.getByRole('option', { name: 'Digits only' }).click();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  // The type is part of the draft of the entity type until that is saved
  await page.getByRole('button', { name: 'Save entity type' }).click();
  const row = page.getByRole('row', { name: new RegExp(code) });
  await expect(row).toContainText('Digits only');

  await page.goto(`/default/catalog/${product.id}/${id}?tab=classification`);
  await page.getByRole('button', { name: 'Add identifier' }).click();
  await page.getByLabel('System').selectOption(code);
  await page.getByLabel('Identifier', { exact: true }).fill('12a');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('The identifier can only have digits')).toBeVisible();
  await page.getByLabel('Identifier', { exact: true }).fill(String(unique));
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: `Edit PLU ${unique} identifier` })).toBeVisible();
  // Edits on a record are kept until it is saved
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(save).toBeDisabled();

  await page.goto(`/default/entity-types/${product.id}`);
  const remove = page.getByRole('button', { name: `Remove PLU ${unique}` });
  await expect(remove).toBeDisabled();
  await page.getByRole('button', { name: `Show the 1 record with PLU ${unique}` }).click();
  await page.getByRole('dialog').getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/catalog/${product.id}/${id}`));

  expect(
    (await page.request.delete(`${base}/entities/${id}/identifiers/${code}/${unique}`)).ok()
  ).toBe(true);
  await page.goto(`/default/entity-types/${product.id}`);
  await remove.click();
  await page.getByRole('button', { name: 'Save entity type' }).click();
  await expect(row).toHaveCount(0);
});
