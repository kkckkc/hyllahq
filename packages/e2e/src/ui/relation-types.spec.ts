import { expect, test } from '@playwright/test';

const base = '/api/workspaces/default';

test('changes the structure of a relation type as far as its relations allow', async ({ page }) => {
  const unique = Date.now();
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}/${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as { id: string };
  };
  const types = ['Box', 'Item'].map(name => ({ code: `${name}_${unique}`.toLowerCase(), name }));
  const records: string[] = [];
  for (const { code, name } of types) {
    const type = await post('entity-types', { code, label: `${name} ${unique}` });
    records.push((await post('entities', { entity_type_id: type.id })).id);
  }
  const label = `Packs ${unique}`;
  const code = `packs_${unique}`;
  await post('relation-types', {
    code,
    label,
    fields: [{ key: 'quantity', label: 'Quantity', kind: 'integer', required: true, min: 1 }]
  });
  await post('relations', {
    type_code: code,
    source_id: records[0],
    target_id: records[1],
    data: { quantity: 2 }
  });

  await page.goto('/default/relation-types');
  const row = page.getByRole('row').filter({ hasText: label });
  const sources = page.getByRole('region', { name: 'Source' });
  const save = page.getByRole('button', { name: 'Save' });

  await row.getByRole('button', { name: `Actions for ${label}` }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await expect(page).toHaveURL(new RegExp(`/relation-types/${code}/edit$`));
  const attributes = page.getByRole('region', { name: 'Attributes' });
  await expect(attributes.getByRole('row').last()).toContainText('Quantity');
  await sources.getByRole('checkbox', { name: `Item ${unique}` }).check();
  await save.click();
  const refusal = page.getByRole('alert');
  await expect(refusal).toContainText(`1 relation has a source of type 'Box ${unique}'`);
  await expect(refusal).toBeInViewport({ ratio: 0.9 });

  await sources.getByRole('checkbox', { name: `Box ${unique}` }).check();
  await attributes.getByRole('button', { name: 'Actions for Quantity' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Pieces');
  await dialog.getByRole('button', { name: 'Change' }).click();
  // It keeps its code, and is saved with the type only
  await expect(attributes.getByRole('row').last()).toContainText(/Pieces\s*quantity/);
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByRole('switch', { name: /^No cycles/ }).check();
  await save.click();
  await expect(page).toHaveURL(/\/relation-types$/);
  await expect(row).toContainText('Pieces');
  await expect(row).toContainText('No cycles');
  await expect(row).toContainText(
    types
      .map(type => type.code)
      .reverse()
      .join(', ')
  );
});

test('creates a relation type', async ({ page }) => {
  const label = `Spare ${Date.now()}`;
  await page.goto('/default/relation-types');
  await page.getByRole('button', { name: 'New relation type' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(label);
  await page
    .getByRole('region', { name: 'Target' })
    .getByRole('textbox', { name: 'Name on records' })
    .fill('Spare part of');
  await page.getByRole('button', { name: 'Add attribute' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Note');
  await dialog.getByRole('combobox', { name: 'Type' }).click();
  await page.getByRole('option', { name: 'Text' }).click();
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Create relation type' }).click();

  const row = page.getByRole('row').filter({ hasText: label });
  await expect(row).toContainText('Spare part of');
  await expect(row).toContainText('Note');
  // The name opens the type too
  await row.getByRole('link', { name: label }).click();
  await expect(page.getByRole('region', { name: 'Attributes' })).toContainText(
    /Note\s*note\s*Text/
  );
});
