import { expect, test } from '@playwright/test';

test('shows the seeded attributes', async ({ page }) => {
  await page.goto('/default/attributes');
  await expect(page.getByText('Brand', { exact: true }).first()).toBeVisible();
});

test('configures an entity type icon for navigation', async ({ page }) => {
  await page.goto('/default/entity-types');
  const main = page.getByRole('navigation', { name: 'Main', exact: true });
  const model = page.getByRole('navigation', { name: 'Entity types', exact: true });
  const icon = page.getByRole('combobox', { name: 'Icon' });
  const save = page.getByRole('button', { name: 'Save entity type' });
  const mainLink = main.getByRole('link', { name: 'Icon test', exact: true });
  const modelLink = model.getByRole('link', { name: 'Icon test', exact: true });
  const choose = async (label: string, field = icon) => {
    await field.click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };

  await expect(
    main.getByRole('link', { name: 'Product', exact: true }).locator('[data-icon="box"]')
  ).toBeVisible();
  await expect(
    main.getByRole('link', { name: 'Brand', exact: true }).locator('[data-icon="tag"]')
  ).toBeVisible();
  await expect(
    main.getByRole('link', { name: 'Material', exact: true }).locator('[data-icon="layers"]')
  ).toBeVisible();

  await model.getByRole('button', { name: 'New entity type' }).click();
  const dialog = page.getByRole('dialog', { name: 'New entity type' });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill('Icon test');
  await choose('Folder', dialog.getByRole('combobox', { name: 'Icon' }));
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(mainLink.locator('[data-icon="folder"]')).toBeVisible();
  await expect(modelLink.locator('[data-icon="folder"]')).toBeVisible();

  await icon.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(icon).toContainText('Ruler');
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(icon).toContainText('Folder');
  await expect(save).toBeDisabled();

  await choose('Truck');
  await save.click();
  await expect(mainLink.locator('[data-icon="truck"]')).toBeVisible();
  await page.reload();
  await expect(icon).toContainText('Truck');
  await expect(modelLink.locator('[data-icon="truck"]')).toBeVisible();

  await page.keyboard.press('[');
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await expect(mainLink.locator('[data-icon="truck"]')).toBeVisible();

  await choose('Default');
  await save.click();
  await expect(mainLink.locator('[data-icon="box"]')).toBeVisible();
});

test('keeps a localized value when a confirmed attribute save is rejected', async ({ page }) => {
  const base = '/api/workspaces/default';
  const create = async (path: string, data: Record<string, unknown>) => {
    const response = await page.request.post(`${base}/${path}`, { data });
    expect(response.status()).toBe(201);
    return (await response.json()) as { id: string };
  };
  const group = await create('attribute-groups', {
    code: 'migration_test',
    label: 'Migration test'
  });
  const attribute = await create('attributes', {
    code: 'migration_label',
    label: 'Migration label',
    type: 'text',
    config: {},
    localizable: true,
    group_ids: [group.id]
  });
  const type = await create('entity-types', {
    code: 'migration_record',
    label: 'Migration record',
    base_group_ids: [group.id]
  });
  const record = await create('entities', { entity_type_id: type.id });
  const valuesPath = `${base}/entities/${record.id}`;
  const seeded = await page.request.put(`${valuesPath}/values/${attribute.id}/en/*/*`, {
    data: { value: 'Localized value' }
  });
  expect(seeded.ok()).toBe(true);

  await page.goto(`/default/attributes/${attribute.id}/edit`);
  await page.getByRole('switch', { name: /Language/ }).click();
  await page.getByRole('textbox', { name: 'Label', exact: true }).fill('a'.repeat(201));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '1 will be removed' })).toBeVisible();
  await page.getByRole('button', { name: 'Apply migration' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Edit Migration label' })).toBeVisible();

  const definition = await page.request.get(`${base}/attributes/${attribute.id}`);
  expect(await definition.json()).toMatchObject({ label: 'Migration label', localizable: true });
  const candidates = await page.request.get(`${valuesPath}/value-candidates`);
  expect(await candidates.json()).toMatchObject([{ locale: 'en', value: 'Localized value' }]);
});

test('shows the seeded category trees', async ({ page }) => {
  await page.goto('/default/category-trees');
  await expect(page.getByRole('heading').first()).toBeVisible();
});
