import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

// Without transitions, so that the long attribute list is not clicked while it is still opening
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const deleteRules = async (page: Page, code: string) => {
  const rules = (await (await page.request.get(`${base}/rules`)).json()) as {
    id: string;
    code: string;
  }[];
  for (const rule of rules.filter(candidate => candidate.code === code)) {
    await page.request.delete(`${base}/rules/${rule.id}`);
  }
};

// The rule would fill the brand of records other tests create, so it is deleted afterwards
test('defines a default in the app, which new records get and name as its source', async ({
  page
}) => {
  const code = `e2e_brand_${Date.now()}`;
  try {
    await page.goto('/default/rules');
    await page.getByRole('button', { name: 'Add rule' }).click();
    const dialog = page.getByRole('dialog', { name: 'New rule' });
    await dialog.getByLabel('Name', { exact: true }).fill('House brand');
    await dialog.getByLabel('Code', { exact: true }).fill(code);
    await dialog.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    // They load for the chosen type and move the fields below, so they are waited for
    await expect(dialog.getByRole('group', { name: /^Families/ })).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await dialog.getByLabel('Default value').fill('Nordkap');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('row', { name: new RegExp(`House brand.*${code}`) })).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(`E2E Rules ${Date.now()}`);
    await page.getByRole('button', { name: 'Create record' }).click();
    await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Nordkap');

    await page
      .getByLabel('Brand', { exact: true })
      .locator('xpath=ancestor::*[.//button[@aria-label="Where this value came from"]][1]')
      .getByRole('button', { name: 'Where this value came from' })
      .click();
    const details = page.getByRole('dialog', { name: 'Where this value came from' });
    const table = details.getByRole('table', { name: /in the order they were weighed/ });
    await expect(
      table.getByRole('row', { name: /Rule: House brand.*Nordkap.*Shown/ })
    ).toBeVisible();
  } finally {
    await deleteRules(page, code);
  }
});

test('limits a rule to records that meet a condition', async ({ page }) => {
  const code = `e2e_condition_${Date.now()}`;
  try {
    await page.goto('/default/rules');
    await page.getByRole('button', { name: 'Add rule' }).click();
    const dialog = page.getByRole('dialog', { name: 'New rule' });
    await dialog.getByLabel('Name', { exact: true }).fill('No brand yet');
    await dialog.getByLabel('Code', { exact: true }).fill(code);
    await dialog.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await expect(dialog.getByRole('group', { name: /^Families/ })).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await dialog.getByLabel('Default value').fill('Nordkap');

    await dialog.getByRole('button', { name: 'Add condition' }).click();
    // A condition that is not filled in keeps the rule from being saved
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    await dialog.getByRole('combobox', { name: 'Condition attribute' }).click();
    await page.getByRole('option', { name: 'VAT rate (%)', exact: true }).click();
    await dialog.getByLabel('Value to match').fill('99');
    await dialog.getByRole('button', { name: 'Try on records' }).click();
    await expect(dialog.getByText('There are no records the rule applies to.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('row', { name: /No brand yet.*equals 99/ })).toBeVisible();

    await page.getByRole('row', { name: new RegExp(code) }).click();
    const editing = page.getByRole('dialog', { name: 'No brand yet' });
    await expect(editing.getByLabel('Value to match')).toHaveValue('99');
    await editing.getByRole('button', { name: 'Remove condition 1' }).click();
    await expect(editing.getByLabel('Value to match')).toHaveCount(0);
  } finally {
    await deleteRules(page, code);
  }
});

// Not saved, so that the prices of other tests are left alone
test('tries a calculated price in the currency chosen on the rule', async ({ page }) => {
  await page.goto('/default/rules');
  await page.getByRole('button', { name: 'Add rule' }).click();
  const dialog = page.getByRole('dialog', { name: 'New rule' });
  await dialog.getByLabel('Name', { exact: true }).fill('Calculated price');
  await dialog.getByLabel('Code', { exact: true }).fill('e2e_price');
  await dialog.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await expect(dialog.getByRole('group', { name: /^Families/ })).toBeVisible();
  await dialog.getByRole('combobox', { name: 'What it does' }).click();
  await page.getByRole('option', { name: 'Calculate a number or price' }).click();

  // The currencies the attribute accepts are offered, with the first one chosen
  await dialog.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'List price', exact: true }).click();
  const currency = dialog.getByRole('combobox', { name: 'Currency to write' });
  await expect(currency).toHaveText('EUR');
  await currency.click();
  await expect(page.getByRole('option')).toHaveText(['EUR', 'SEK', 'USD']);
  await page.getByRole('option', { name: 'SEK' }).click();
  await expect(currency).toHaveText('SEK');

  // An attribute that accepts any currency lets it be typed
  await dialog.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'Cost price', exact: true }).click();
  await dialog.getByLabel('Formula').fill('9.99 * 1.25');
  await expect(dialog.getByRole('button', { name: 'Try on records' })).toBeDisabled();
  await dialog.getByLabel('Currency to write').fill('eur');
  await dialog.getByRole('button', { name: 'Try on records' }).click();
  await expect(dialog.getByRole('row', { name: /Cost price.*12\.49 EUR/ }).first()).toBeVisible();
});
