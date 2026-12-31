import { expect, type Locator, test } from '@playwright/test';
import { addCondition } from '../support/conditions';
import { pickOption } from '../support/dropdown';

/** The select of what must match, which follows the one of the field. */
const matchSelect = (row: Locator) => row.getByRole('combobox').nth(1);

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
  const row = (within: Locator, condition: string) =>
    within.getByRole('group', { name: new RegExp(`^Condition \\d+: ${condition}$`) });
  const range = await addCondition(dialog, 'In the range of channel');
  await pickOption(matchSelect(range), 'Web shop');
  const complete = await addCondition(dialog, 'Completeness for');
  await pickOption(matchSelect(complete), 'Web shop · en');
  await expect(complete.getByText('Does not count yet')).toBeVisible();
  await complete.getByLabel('Incomplete only').check();
  await complete.getByLabel('Complete to at least, in percent').fill('20');
  await pickOption(
    matchSelect(await addCondition(dialog, 'Translation')),
    'Outdated in Swedish (Sweden)'
  );
  const signal = await addCondition(dialog, 'Signals of channel');
  await pickOption(matchSelect(signal), 'Web shop');
  await pickOption(signal.getByLabel('Signal', { exact: true }), 'Return rate');
  await signal.getByLabel('Return rate At least').fill('5');
  await signal.getByLabel('Return rate At least').blur();
  await pickOption(signal.getByLabel('Locale of the signal'), 'the whole channel');

  for (const words of [
    'in the range of channel Web shop',
    'completeness at least 20% for Web shop · English',
    'completeness at most 99% for Web shop · English',
    'with an outdated translation into Swedish (Sweden)',
    /Return rate: from 5% \(the whole channel\)/
  ]) {
    await expect(dialog.getByText(words)).toBeVisible();
  }
  await expect(dialog.getByText('Does not count yet')).toBeHidden();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const again = await open();
  await expect(matchSelect(row(again, 'In the range of channel'))).toHaveText('Web shop');
  await expect(matchSelect(row(again, 'Completeness for'))).toHaveText('Web shop · en');
  await expect(again.getByLabel('Incomplete only')).toBeChecked();
  await expect(again.getByLabel('Complete to at least, in percent')).toHaveValue('20');
  await expect(matchSelect(row(again, 'Translation'))).toHaveText('Outdated in Swedish (Sweden)');
  await expect(again.getByLabel('Return rate At least')).toHaveValue('5');
  await expect(again.getByLabel('Locale of the signal')).toHaveText('the whole channel');

  await pickOption(again.getByLabel('Signal', { exact: true }), 'Listing status');
  await again.getByLabel('Suppressed').check();
  await expect(again.getByText(/Listing status: Suppressed/)).toBeVisible();

  // Removing the condition takes away all that is about its signals
  await again.getByRole('button', { name: /^Remove condition \d+: Signals of channel$/ }).click();
  await expect(again.getByRole('button', { name: 'Add condition' })).toBeFocused();
  await expect(again.getByLabel('Signal', { exact: true })).toBeHidden();
  await expect(again.getByText(/Listing status/)).toBeHidden();
});

test('matches all or any of the conditions, for product models or variants', async ({ page }) => {
  const unique = Date.now();
  const base = '/api/workspaces/default';
  const tree = `any_${unique}`;
  const label = `Any ${unique}`;
  const get = async <T>(path: string) => {
    const response = await page.request.get(`${base}${path}`);
    await expect(response).toBeOK();
    return (await response.json()) as T;
  };
  const type = (
    await get<{ id: string; label: string; can_be_categorized: boolean }[]>('/entity-types')
  ).find(one => one.can_be_categorized)!;
  const count = async (rule: object) => {
    const response = await page.request.post(`${base}/category-rule-preview`, {
      data: { rule: { entity_type_id: type.id, ...rule } }
    });
    await expect(response).toBeOK();
    return ((await response.json()) as { total: number }).total;
  };
  const response = await page.request.post(`${base}/category-trees`, {
    data: { code: tree, label: tree, kind: 'channel' }
  });
  await expect(response).toBeOK();

  await page.goto(`/default/category-trees/${tree}`);
  await page.getByRole('button', { name: 'New category' }).click();
  const dialog = page.getByRole('dialog', { name: 'New category' });
  await dialog.getByLabel('Name', { exact: true }).fill(label);
  await dialog.getByRole('radio', { name: /Smart/ }).click();
  await pickOption(dialog.getByLabel('Record type'), type.label);
  const now = dialog.getByRole('region', { name: 'Matching products' });
  const total = (number: number) =>
    expect(now.getByText(String(number), { exact: true }).first()).toBeVisible();
  const match = dialog.getByLabel('How many conditions must match');

  const first = await addCondition(dialog, 'Status');
  await expect(first).toContainText('Does not count yet');
  await first.getByLabel('Draft').check();
  const drafts = await count({ status: 'draft' });
  await expect(first).toContainText(`Matches ${drafts} alone`);

  await pickOption(match, 'any');
  const second = await addCondition(dialog, 'Status');
  await second.getByLabel('Active').check();
  const active = await count({ status: 'active' });
  await expect(second).toContainText(`Matches ${active} alone`);
  await total(drafts + active);
  await expect(now.getByText(/any of: status Draft or status Active/i)).toBeVisible();
  // The same field can be asked twice where all must match, which nothing does here
  await pickOption(match, 'all');
  await total(0);
  await pickOption(match, 'any');

  const any_of = [{ status: 'draft' }, { status: 'active' }];
  await pickOption(dialog.getByLabel('What is included'), 'variants');
  const variants = await count({ applies_to: 'variants', any_of });
  expect(variants).toBeGreaterThan(0);
  expect(variants).not.toBe(drafts + active);
  await total(variants);
  await dialog.getByRole('button', { name: 'Create smart category' }).click();
  await page.getByRole('button', { name: 'Open category' }).click();
  const products = page.getByRole('region', { name: 'Products' });
  await expect(products.getByRole('tab', { name: `In the category (${variants})` })).toBeVisible();
  await expect(products.getByRole('row').nth(1)).toContainText('Variant');

  // It opens as it was saved
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit criteria' }).click();
  const edit = page.getByRole('dialog', { name: `Criteria of ${label}` });
  await expect(edit.getByLabel('What is included')).toHaveText('variants');
  await expect(edit.getByLabel('How many conditions must match')).toHaveText('any');
  await expect(edit.getByRole('group', { name: /^Condition/ })).toHaveCount(2);
  await edit.getByRole('button', { name: 'Remove condition 1: Status' }).click();
  await pickOption(edit.getByLabel('How many conditions must match'), 'all');
  await pickOption(edit.getByLabel('What is included'), 'product models');
  const matching = edit.getByRole('region', { name: 'Matching products' });
  await expect(matching.getByText(String(active), { exact: true }).first()).toBeVisible();
  await expect(matching.getByRole('status')).toHaveText(/^records? match(es)? now$/);
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(products.getByRole('tab', { name: `In the category (${active})` })).toBeVisible();
});

test('asks what a product is not and what it lacks, and says when a condition is broken', async ({
  page
}) => {
  const unique = Date.now();
  const base = '/api/workspaces/default';
  const tree = `tests_${unique}`;
  const label = `Tests ${unique}`;
  const catalog = `gone_${unique}`;
  const post = async <T = { id: string }>(path: string, data: unknown) => {
    const response = await page.request.post(`${base}${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as T;
  };
  const types = await page.request.get(`${base}/entity-types`);
  const type = ((await types.json()) as { id: string; can_be_categorized: boolean }[]).find(
    one => one.can_be_categorized
  )!;
  const count = async (...conditions: object[]) =>
    (
      await post<{ total: number }>('/category-rule-preview', {
        criteria: { entity_type_id: type.id, record_filter: { match: 'all', conditions } }
      })
    ).total;
  const attributeId = async (code: string) => {
    const attributes = await page.request.get(`${base}/attributes`);
    return ((await attributes.json()) as { id: string; code: string }[]).find(
      one => one.code === code
    )!.id;
  };
  await post('/category-trees', { code: tree, label: tree, kind: 'channel' });
  await post('/catalogs', { code: catalog, label: catalog });
  const category = await post(`/category-trees/${tree}/categories`, {
    code: 'smart',
    label,
    criteria: { entity_type_id: type.id, record_filter: { match: 'all', conditions: [] } }
  });
  await page.goto(`/default/category-trees/${tree}/${category.id}`);
  const open = async () => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Edit criteria' }).click();
    return page.getByRole('dialog', { name: `Criteria of ${label}` });
  };
  const dialog = await open();

  const status = await addCondition(dialog, 'Status');
  await status.getByLabel('Draft').check();
  await pickOption(status.getByLabel('Test'), 'Is none of');
  await expect(status.getByLabel('Draft')).toBeChecked();
  const notDraft = await count({ field: 'status', op: 'none_of', values: ['draft'] });
  await expect(status).toContainText(`Matches ${notDraft} alone`);
  await expect(dialog.getByText('not status Draft')).toBeVisible();

  const name = await addCondition(dialog, 'Name');
  await expect(name.getByLabel('Test')).toHaveText('Equals');
  await pickOption(name.getByLabel('Test'), 'Is empty');
  const nameId = await attributeId('name');
  const nameless = await count({ field: 'attribute', attribute_id: nameId, op: 'is_empty' });
  await expect(name).toContainText(`Matches ${nameless} alone`);
  await pickOption(name.getByLabel('Test'), 'Is not empty');
  const named = await count({ field: 'attribute', attribute_id: nameId, op: 'is_not_empty' });
  expect(named).toBeGreaterThan(nameless);
  await expect(name).toContainText(`Matches ${named} alone`);

  await pickOption(name.getByLabel('Test'), 'Contains');
  await name.getByLabel('Text to look for').fill('MERINO');
  const found = await count({
    field: 'attribute',
    attribute_id: nameId,
    op: 'contains',
    text: 'merino'
  });
  expect(found).toBeGreaterThan(0);
  await expect(name).toContainText(`Matches ${found} alone`);
  await pickOption(name.getByLabel('Test'), 'Is not empty');

  const kept = await addCondition(dialog, 'Catalog');
  await pickOption(kept.getByLabel('Test'), 'Is none of');
  await kept.getByLabel(catalog).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  const products = page.getByRole('region', { name: 'Products' });
  const both = await count(
    { field: 'status', op: 'none_of', values: ['draft'] },
    { field: 'attribute', attribute_id: nameId, op: 'is_not_empty' }
  );
  const held = products.getByRole('tab', { name: `In the category (${both})` });
  await expect(held).toBeVisible();

  // The products stay when what a condition is about goes away
  const removed = await page.request.delete(`${base}/catalogs/${catalog}`);
  await expect(removed).toBeOK();
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('refers to something that is gone');
  await expect(held).toBeVisible();
  const again = await open();
  await again.getByRole('button', { name: /^Remove condition 3/ }).click();
  await again.getByRole('button', { name: 'Save' }).click();
  await expect(again).toBeHidden();
  await expect(page.getByRole('alert')).toBeHidden();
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
  const rules = dialog.getByRole('region', { name: 'Conditions' });
  await pickOption(rules.getByLabel('Record type'), 'Product');
  const text = await addCondition(rules, 'Contains text (at least 3 characters)');
  await text.getByRole('textbox').fill(name);
  const preview = dialog.getByRole('region', { name: 'Matching products' });
  const records = preview.getByRole('region', { name: 'Matching records' });
  await expect(records.getByRole('listitem')).toHaveCount(1);
  await expect(records).toContainText(name);
  await expect(records).toContainText(id!);
  await expect(records).toContainText(record!.family_label);
  await expect(preview.getByRole('list', { name: 'Status' })).toHaveText(/^Draft 1$/);
  await expect(preview.getByText(/^Matches on:/)).toContainText(name);
  await expect(preview.getByText(/^1 is a draft\./)).toBeVisible();
  await (await addCondition(rules, 'Status')).getByLabel('Active').check();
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

  // The conditions are cleared as well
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

test('changes a category in dialogs that open in their first field', async ({ page }) => {
  const unique = Date.now();
  const base = '/api/workspaces/default';
  const tree = `dialogs_${unique}`;
  const label = `Dialogs ${unique}`;
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as { id: string };
  };
  await post('/category-trees', { code: tree, label: tree, kind: 'channel' });
  const category = await post(`/category-trees/${tree}/categories`, { code: 'manual', label });
  await page.goto(`/default/category-trees/${tree}/${category.id}`);

  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  const rename = page.getByRole('dialog', { name: `Rename ${label}` });
  await expect(rename.getByLabel('Name', { exact: true })).toBeFocused();
  await expect(rename.getByText('The code cannot be changed.')).toBeVisible();
  await rename.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(rename).toBeHidden();

  // The conditions and what they match come and go with the kind of the category
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Make smart' }).click();
  const criteria = page.getByRole('dialog', { name: `Criteria of ${label}` });
  const manual = criteria.getByRole('radio', { name: /Manual/ });
  await expect(manual).toBeChecked();
  await expect(manual).toBeFocused();
  await expect(criteria.getByText(/^A manual category holds only/)).toBeVisible();
  await criteria.getByRole('radio', { name: /Smart/ }).click();
  await expect(criteria.getByRole('region', { name: 'Conditions' })).toBeVisible();
  await expect(criteria.getByText(/records? match(es)? now/)).toBeVisible();
  await manual.click();
  await expect(criteria.getByRole('region', { name: 'Conditions' })).toBeHidden();
});

test('starts the conditions from the record list, and sets exceptions up front', async ({
  page
}) => {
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
  const elsewhere = `Elsewhere ${unique}`;
  const other = await page.request.post(`${base}/category-trees/${tree}/categories`, {
    data: { code: 'elsewhere', label: elsewhere }
  });
  await expect(other).toBeOK();
  const { id: elsewhereId } = (await other.json()) as { id: string };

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
  const query = new URLSearchParams({
    filter: JSON.stringify({
      match: 'all',
      conditions: [
        { field: 'text', text: `Jacket ${unique}` },
        { field: 'status', op: 'any_of', values: ['draft'] },
        { field: 'category', op: 'none_of', values: [elsewhereId] }
      ]
    })
  });
  await page.goto(`/default/catalog/${entityTypeId}?${query}`);
  await expect(page.getByRole('link', { name: kept })).toBeVisible();

  const dialog = await openDialog();
  await dialog.getByLabel('Name', { exact: true }).fill(label);
  await dialog.getByRole('button', { name: copyName }).click();
  await expect(dialog.getByText('Copied from the list of Product.')).toBeVisible();
  await expect(dialog.getByText(`cannot use them: not in category ${elsewhere}`)).toBeVisible();
  const rules = dialog.getByRole('region', { name: 'Conditions' });
  await expect(rules.getByRole('textbox')).toHaveValue(`Jacket ${unique}`);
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
    preview.getByText('2 match the conditions · 1 added by exception · 1 kept out')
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
