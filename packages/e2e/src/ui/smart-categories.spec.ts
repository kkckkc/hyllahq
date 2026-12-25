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

test('edits completeness, channel, translation and signal criteria', async ({ page }) => {
  const unique = Date.now();
  const base = '/api/workspaces/default';
  const tree = `criteria_${unique}`;
  const label = `Criteria ${unique}`;
  const types = await page.request.get(`${base}/entity-types`);
  await expect(types).toBeOK();
  const type = ((await types.json()) as { id: string; can_be_categorized: boolean }[]).find(
    one => one.can_be_categorized
  )!;
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as { id: string };
  };
  await post('/category-trees', { code: tree, label: tree, kind: 'channel' });
  const category = await post(`/category-trees/${tree}/categories`, {
    code: 'smart',
    label,
    rule: { entity_type_id: type.id }
  });
  await page.goto(`/default/category-trees/${tree}/${category.id}`);

  const open = async () => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Edit criteria' }).click();
    const dialog = page.getByRole('dialog', { name: `Criteria of ${label}` });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  const dialog = await open();
  await dialog.getByLabel('In the range of channel').selectOption('web');
  await dialog.getByLabel('Completeness for').selectOption('web|en');
  await expect(dialog.getByText('Set a limit for this to count.')).toBeVisible();
  await dialog.getByLabel('Incomplete only').check();
  await dialog.getByLabel('Complete to at least, in percent').fill('20');
  await dialog.getByLabel('Translation').selectOption('sv-SE');
  await dialog.getByLabel('Signals of channel').selectOption('web');
  await dialog.getByLabel('Signal', { exact: true }).selectOption('return_rate');
  await dialog.getByLabel('Return rate At least').fill('5');
  await dialog.getByLabel('Return rate At least').blur();
  await dialog.getByLabel('Locale of the signal').selectOption('');

  for (const words of [
    'in the range of channel Web shop',
    'completeness at least 20% for Web shop · English',
    'completeness at most 99% for Web shop · English',
    'with an outdated translation into Swedish (Sweden)',
    /Return rate: from 5% \(the whole channel\)/
  ]) {
    await expect(dialog.getByText(words)).toBeVisible();
  }
  await expect(dialog.getByText('Set a limit for this to count.')).toBeHidden();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const again = await open();
  await expect(again.getByLabel('In the range of channel')).toHaveValue('web');
  await expect(again.getByLabel('Completeness for')).toHaveValue('web|en');
  await expect(again.getByLabel('Incomplete only')).toBeChecked();
  await expect(again.getByLabel('Complete to at least, in percent')).toHaveValue('20');
  await expect(again.getByLabel('Translation')).toHaveValue('sv-SE');
  await expect(again.getByLabel('Return rate At least')).toHaveValue('5');
  await expect(again.getByLabel('Locale of the signal')).toHaveValue('');

  await again.getByLabel('Signal', { exact: true }).selectOption('listing_status');
  await again.getByLabel('Suppressed').check();
  await expect(again.getByText(/Listing status: Suppressed/)).toBeVisible();

  // Taking the channel away takes away what is about its signals
  await again.getByLabel('Signals of channel').selectOption({ label: 'Not filtered' });
  await expect(again.getByLabel('Signal', { exact: true })).toBeHidden();
  await expect(again.getByText(/Listing status/)).toBeHidden();
});

test('creates a smart category in a dialog that shows what it would hold', async ({ page }) => {
  const unique = Date.now();
  const label = `Dialog ${unique}`;
  const name = `Preview ${unique}`;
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
  const found = await page.request.get(
    `/api/workspaces/default/entities/search?entity_type_id=${entityTypeId}&q=${unique}`
  );
  await expect(found).toBeOK();
  const [record] = ((await found.json()) as { items: { family_label: string }[] }).items;

  await page.goto('/default/category-trees');
  await page.getByRole('button', { name: 'New category' }).click();
  const dialog = page.getByRole('dialog', { name: 'New category' });
  await dialog.getByLabel('Name', { exact: true }).fill(label);
  await expect(dialog.getByText(/^Path:/)).toContainText(label);
  await expect(dialog.getByText('0', { exact: true })).toBeVisible();

  await dialog.getByRole('radio', { name: /Smart/ }).click();
  await expect(dialog.getByText(/records? match(es)? now/)).toBeVisible();

  // The preview tells the matches apart, and says that drafts are not released yet
  const rules = dialog.getByRole('region', { name: 'Rules' });
  const selectWith = (option: string) =>
    rules.getByRole('combobox').filter({ has: page.getByRole('option', { name: option }) });
  await selectWith('Product').first().selectOption(entityTypeId!);
  await dialog.getByLabel(/^Contains text/).fill(name);
  const preview = dialog.getByRole('region', { name: 'Matching products' });
  const records = preview.getByRole('region', { name: 'Matching records' });
  await expect(records.getByRole('listitem')).toHaveCount(1);
  await expect(records).toContainText(name);
  await expect(records).toContainText(id!);
  await expect(records).toContainText(record!.family_label);
  await expect(preview.getByRole('list', { name: 'Status' })).toHaveText(/^Draft 1$/);
  await expect(preview.getByText(/^Matches on:/)).toContainText(name);
  await expect(preview.getByText(/^1 is a draft\./)).toBeVisible();
  await selectWith('Archived').selectOption('active');
  await expect(preview.getByText(/^1 is a draft\./)).toBeHidden();
  await expect(records).toBeHidden();

  await dialog.getByRole('button', { name: 'Create smart category' }).click();

  const created = page.getByRole('dialog', { name: 'Category created' });
  await expect(created).toContainText(label);
  await expect(created.getByText(/records? in it right now/)).toBeVisible();
  await expect(created.getByRole('button', { name: 'Open category' })).toBeFocused();
  await created.getByRole('button', { name: 'Open category' }).click();
  await expect(page.getByRole('heading', { name: label, level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Categories' }).getByText(label)).toBeVisible();
});

test('creates one category after another, and a child that it opens', async ({ page }) => {
  const unique = Date.now();
  const tree = `created_${unique}`;
  const response = await page.request.post('/api/workspaces/default/category-trees', {
    data: { code: tree, label: tree, kind: 'channel' }
  });
  await expect(response).toBeOK();
  await page.goto(`/default/category-trees/${tree}`);
  await page.getByRole('button', { name: 'New category' }).click();
  const dialog = page.getByRole('dialog', { name: 'New category' });
  const created = page.getByRole('dialog', { name: 'Category created' });
  const name = dialog.getByLabel('Name', { exact: true });
  const sidebar = page.getByRole('navigation', { name: 'Categories' });

  // The rules are cleared as well
  await name.fill('First');
  await dialog.getByRole('radio', { name: /Smart/ }).click();
  await dialog.getByRole('button', { name: 'Create smart category' }).click();
  await created.getByRole('button', { name: 'Create another' }).click();
  await expect(name).toHaveValue('');
  await expect(name).toBeFocused();
  await expect(dialog.getByRole('radio', { name: /Manual/ })).toBeChecked();

  await name.fill('Second');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(created.getByText('A manual category is empty')).toBeVisible();
  await created.getByRole('button', { name: 'Close' }).click();
  await expect(created).toBeHidden();
  await expect(sidebar.getByText('First')).toBeVisible();
  await sidebar.getByText('Second').click();
  await expect(page.getByRole('heading', { name: 'Second', level: 1 })).toBeVisible();

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Add child' }).click();
  await name.fill('Child');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(created).toContainText('Second › Child');
  await created.getByRole('button', { name: 'Open category' }).click();
  await expect(page.getByRole('heading', { name: 'Child', level: 1 })).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('starts the rules from the record list, and sets exceptions up front', async ({ page }) => {
  const unique = Date.now();
  const base = '/api/workspaces/default';
  const tree = `copied_${unique}`;
  const label = `Copied ${unique}`;
  const kept = `Jacket ${unique} kept`;
  const dropped = `Jacket ${unique} dropped`;
  const pinned = `Boots ${unique}`;
  const response = await page.request.post(`${base}/category-trees`, {
    data: { code: tree, label: tree, kind: 'channel' }
  });
  await expect(response).toBeOK();

  const openDialog = async () => {
    await page.goto(`/default/category-trees/${tree}`);
    await page.getByRole('button', { name: 'New category' }).click();
    const dialog = page.getByRole('dialog', { name: 'New category' });
    await dialog.getByRole('radio', { name: /Smart/ }).click();
    return dialog;
  };
  const copyName = 'Copy filters from the product list';

  // Nothing to copy before a list was visited
  const early = await openDialog();
  await expect(early.getByRole('button', { name: copyName })).toBeDisabled();
  await expect(early.getByText('Filter the product list first')).toBeVisible();

  let entityTypeId = '';
  for (const name of [kept, dropped, pinned]) {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Create record' }).click();
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    entityTypeId = new URL(page.url()).pathname.split('/').at(-2)!;
  }
  const query = new URLSearchParams({ q: `Jacket ${unique}`, status: 'draft' });
  await page.goto(`/default/catalog/${entityTypeId}?${query}`);
  await expect(page.getByRole('link', { name: kept })).toBeVisible();

  const dialog = await openDialog();
  await dialog.getByLabel('Name', { exact: true }).fill(label);
  await dialog.getByRole('button', { name: copyName }).click();
  await expect(dialog.getByText('Copied from the list of Product.')).toBeVisible();
  await expect(dialog.getByLabel(/^Contains text/)).toHaveValue(`Jacket ${unique}`);
  const preview = dialog.getByRole('region', { name: 'Matching products' });
  await expect(preview.getByText('records match now')).toBeVisible();
  await expect(preview.getByRole('listitem').filter({ hasText: 'Jacket' })).toHaveCount(2);

  const exceptions = dialog.getByRole('region', { name: 'Exceptions' });
  const find = exceptions.getByRole('searchbox', { name: 'Find products' });
  await find.fill(pinned);
  await exceptions.getByRole('button', { name: `Always include ${pinned}` }).click();
  await find.press('Enter');
  await expect(dialog).toBeVisible();
  await find.fill(dropped);
  await exceptions.getByRole('button', { name: `Always include ${dropped}` }).click();
  // The other choice replaces the first
  await exceptions.getByRole('button', { name: `Never include ${dropped}` }).click();
  await expect(
    exceptions.getByRole('list', { name: 'Always include' }).getByRole('listitem')
  ).toHaveCount(1);
  await expect(
    preview.getByText('2 match the rules · 1 added by exception · 1 kept out')
  ).toBeVisible();

  await dialog.getByRole('button', { name: 'Create smart category' }).click();
  const created = page.getByRole('dialog', { name: 'Category created' });
  await expect(created.getByText('records in it right now')).toBeVisible();
  await created.getByRole('button', { name: 'Open category' }).click();
  const products = page.getByRole('region', { name: 'Products' });
  const row = (name: string) => products.getByRole('row').filter({ hasText: name });
  await expect(row(kept)).toContainText('By rule');
  await expect(row(pinned)).toContainText('Pinned');
  await expect(row(dropped)).toBeHidden();
  await products.getByRole('tab', { name: 'Excluded (1)' }).click();
  await expect(row(dropped)).toContainText('Excluded');
});
