import { expect, test } from '@playwright/test';
import { addCondition } from '../support/conditions';
import { pickOption } from '../support/dropdown';

// Creates its own records and catalog, so the seeded ones stay as they are
test('fills a catalog by conditions and keeps a product out of it', async ({ page }) => {
  const unique = Date.now();
  const names = [`Rain ${unique} one`, `Rain ${unique} two`];
  const label = `Rules ${unique}`;

  const urls: string[] = [];
  for (const name of names) {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByRole('button', { name: 'Create record' }).click();
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    urls.push(page.url());
  }

  const workspacePath = new URL(urls[0]!).pathname.split('/')[1];
  await page.goto(`/${workspacePath}/channels`);
  await page.getByRole('button', { name: 'New catalog' }).click();
  const dialog = page.getByRole('dialog', { name: 'New catalog' });
  await dialog.getByLabel('Name', { exact: true }).fill(label);
  await dialog.getByRole('radio', { name: /^By conditions/ }).click();
  await pickOption(dialog.getByLabel('Record type'), 'Product');
  const row = await addCondition(dialog, 'Contains text (at least 3 characters)');
  await row.getByRole('textbox').fill(`Rain ${unique}`);
  await expect(dialog.getByText('2 join on save · 0 leave on save')).toBeVisible();

  // One that is never included does not join
  await dialog.getByRole('searchbox', { name: 'Find products' }).fill(names[1]!);
  await dialog.getByRole('button', { name: `Never include ${names[1]}` }).click();
  await expect(dialog.getByText('1 joins on save · 0 leave on save')).toBeVisible();
  await dialog.getByRole('button', { name: 'Create catalog' }).click();
  await expect(dialog).toBeHidden();
  const section = page.getByRole('region', { name: label });
  await expect(section).toContainText('Chosen by conditions');

  // Reopened, it shows what was saved, and saving again moves nothing
  await section.getByRole('link', { name: label, exact: true }).click();
  await page.getByRole('button', { name: 'Edit rules' }).click();
  const edit = page.getByRole('dialog', { name: 'Assortment rules' });
  await expect(edit.getByRole('list', { name: 'Never include' })).toContainText(names[1]!);
  await expect(edit.getByText('0 join on save · 0 leave on save')).toBeVisible();
  await edit.getByRole('button', { name: 'Cancel' }).click();

  await page.goto(urls[0]!);
  await page.getByRole('link', { name: 'Classification', exact: true }).click();
  const setting = page.getByRole('listitem').filter({ hasText: label });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const choose = async (mode: string, state: string) => {
    await setting.getByRole('button', { name: label }).click();
    await page.getByRole('menuitem', { name: mode, exact: true }).click();
    // Shown before it is saved, and still there afterwards
    await expect(setting).toContainText(state);
    await save.click();
    await expect(save).toBeHidden();
    await page.reload();
    await expect(setting).toContainText(state);
  };
  await expect(setting).toContainText('In catalog by rule');
  await choose('Never include', 'Outside catalog');
  await choose('Follow the conditions', 'In catalog by rule');
});

test('keeps the conditions of a record type when another is removed', async ({ page }) => {
  await page.goto('/default/channels');
  await page.getByRole('button', { name: 'New catalog' }).click();
  const dialog = page.getByRole('dialog', { name: 'New catalog' });
  await dialog.getByRole('radio', { name: /^By conditions/ }).click();
  await pickOption(dialog.getByLabel('Record type'), 'Product');
  const product = dialog.getByRole('region', { name: 'Conditions for Product' });
  const text = 'Contains text (at least 3 characters)';
  await (await addCondition(product, text)).getByRole('textbox').fill('first');

  await dialog.getByRole('button', { name: 'Add another record type' }).click();
  await pickOption(dialog.getByLabel('Record type').nth(1), 'Brand');
  const brand = dialog.getByRole('region', { name: 'Conditions for Brand' });
  await (await addCondition(brand, text)).getByRole('textbox').fill('second');

  await dialog.getByRole('button', { name: 'Remove the conditions for Product' }).click();
  await expect(product).toBeHidden();
  await expect(brand.getByRole('textbox')).toHaveValue('second');
});
