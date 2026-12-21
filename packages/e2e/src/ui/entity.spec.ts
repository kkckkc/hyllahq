import { expect, test } from '@playwright/test';

// Creates its own record, so the seeded ones stay as they are
test('creates a record and edits its brand', async ({ page }) => {
  const name = `E2E Product ${Date.now()}`;

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();

  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Brand', { exact: true }).fill('Nordkap');
  await page.getByRole('button', { name: 'Create record' }).click();
  // The form to create it has a Brand field too, so wait for the record's own page
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Nordkap');
  await page.getByLabel('Brand', { exact: true }).fill('Solvik');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();

  await page.reload();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Solvik');
});

test('proposes category and value edits together, then reviews and approves them', async ({
  page
}) => {
  const unique = Date.now();
  const name = `E2E proposal ${unique}`;
  const category = `Proposal category ${unique}`;
  const tree = `proposal_${unique}`;
  const base = '/api/workspaces/default';
  expect(
    (
      await page.request.post(`${base}/category-trees`, {
        data: { code: tree, label: tree, kind: 'channel' }
      })
    ).ok()
  ).toBe(true);
  const createdCategory = await page.request.post(`${base}/category-trees/${tree}/categories`, {
    data: { code: 'proposal', label: category }
  });
  expect(createdCategory.ok()).toBe(true);
  const categoryId = ((await createdCategory.json()) as { id: string }).id;

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  const recordURL = page.url();
  const entityId = new URL(recordURL).pathname.split('/').at(-1)!;
  await page.getByLabel('Brand', { exact: true }).fill('Proposed brand');
  await page.getByRole('link', { name: 'Classification', exact: true }).click();
  await page.getByRole('button', { name: 'Add category' }).click();
  await page.getByRole('menuitem').filter({ hasText: category }).click();
  await expect(page.getByText(category, { exact: true })).toBeVisible();
  expect(await (await page.request.get(`${base}/entities/${entityId}/categories`)).json()).toEqual(
    []
  );
  await page.getByRole('button', { name: 'Propose…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Propose changes' });
  await dialog.getByRole('textbox').fill(name);
  await dialog.getByRole('button', { name: 'Save as draft' }).click();
  await expect(dialog).toBeHidden();
  expect(await (await page.request.get(`${base}/entities/${entityId}/categories`)).json()).toEqual(
    []
  );

  await page.goto('/default/changes?view=mine');
  const request = page.getByRole('listitem').filter({ hasText: name });
  await request.getByRole('button', { name: 'Review' }).click();
  await expect(request.getByRole('table').getByText('Proposed brand')).toBeVisible();
  await expect(
    request.getByRole('table').getByText(category, { exact: false }).first()
  ).toBeVisible();
  await request.getByRole('link', { name: 'Edit draft' }).click();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Proposed brand');
  await page.getByLabel('Brand', { exact: true }).fill('Revised brand');
  await page.getByRole('link', { name: 'Classification', exact: true }).click();
  await expect(page.getByText(category, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Propose…' }).click();
  await expect(dialog.getByRole('textbox')).toHaveValue(name);
  await dialog.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(dialog).toBeHidden();
  await page.goto('/default/changes?view=mine');
  await request.getByRole('button', { name: 'Review' }).click();
  await expect(request.getByRole('table').getByText('Revised brand')).toBeVisible();
  await request.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(request.getByText('Approved', { exact: false }).first()).toBeVisible();
  const categories = await (
    await page.request.get(`${base}/entities/${entityId}/categories`)
  ).json();
  expect(categories).toEqual(expect.arrayContaining([expect.objectContaining({ id: categoryId })]));
  await page.goto(recordURL);
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Revised brand');

  await page.getByRole('link', { name: 'Classification', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`Remove.*${category}`) }).click();
  await expect(page.getByText(category, { exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(page.getByText(category, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`Remove.*${category}`) }).click();
  await expect(page.getByText(category, { exact: true })).toBeHidden();
  await page.getByRole('link', { name: 'Content', exact: true }).click();
  await page.getByLabel('Brand', { exact: true }).fill('Saved brand');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  expect(await (await page.request.get(`${base}/entities/${entityId}/categories`)).json()).toEqual(
    []
  );
  await page.reload();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Saved brand');
});
