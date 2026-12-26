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
    await page.getByRole('button', { name: 'New rule' }).click();
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('House brand');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Default value').fill('Nordkap');
    await form.getByRole('button', { name: 'Create rule' }).click();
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
    await page.getByRole('button', { name: 'New rule' }).click();
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('No brand yet');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Default value').fill('Nordkap');

    await form.getByRole('button', { name: 'Add condition' }).click();
    // A condition that is not filled in keeps the rule from being saved
    await expect(form.getByRole('button', { name: 'Create rule' })).toBeDisabled();
    // Being empty needs no value; what a condition is about can be changed, which keeps its test
    const condition = form.getByRole('group', { name: /^Condition 1/ });
    await condition.getByLabel('Field').selectOption({ label: 'Brand' });
    await expect(condition).toHaveAccessibleName('Condition 1: Brand');
    await expect(condition.getByText('Fill in to save the rule')).toBeVisible();
    await condition.getByLabel('Test').selectOption('Is empty');
    await expect(condition.getByLabel('Value to match')).toHaveCount(0);
    await expect(form.getByRole('button', { name: 'Create rule' })).toBeEnabled();
    await condition.getByLabel('Field').selectOption({ label: 'VAT rate (%)' });
    await expect(condition.getByLabel('Test')).toHaveValue('is_empty');
    await condition.getByLabel('Test').selectOption('Equals');
    await expect(form.getByRole('button', { name: 'Create rule' })).toBeDisabled();
    await condition.getByLabel('Value to match').fill('99');
    await form.getByRole('button', { name: 'Try on records' }).click();
    await expect(form.getByText('There are no records the rule applies to.')).toBeVisible();
    await form.getByRole('button', { name: 'Create rule' }).click();
    await expect(page.getByRole('row', { name: /No brand yet.*equals 99/ })).toBeVisible();

    const row = page.getByRole('row', { name: new RegExp(code) });
    await row.getByRole('link', { name: 'No brand yet' }).click();
    await expect(page).toHaveURL(new RegExp(`/rules/${code}/edit$`));
    await expect(form.getByLabel('Code', { exact: true })).not.toBeEditable();
    await expect(form.getByLabel('Value to match')).toHaveValue('99');
    await form.getByRole('button', { name: 'Remove condition 1: VAT rate (%)' }).click();
    await expect(form.getByLabel('Value to match')).toHaveCount(0);
    await form.getByRole('switch', { name: 'Enabled' }).uncheck();
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/rules$/);
    await expect(row).toContainText('Off');
    await expect(row).not.toContainText('equals 99');

    await row.getByRole('button', { name: 'Actions for No brand yet' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
  } finally {
    await deleteRules(page, code);
  }
});

test('limits a rule to records that meet any of its conditions', async ({ page }) => {
  const code = `e2e_any_${Date.now()}`;
  try {
    await page.goto('/default/rules');
    await page.getByRole('button', { name: 'New rule' }).click();
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('Any of these');
    await form.getByLabel('Code', { exact: true }).fill(code);
    // What can be asked depends on the type
    await expect(form.getByRole('button', { name: 'Add condition' })).toBeDisabled();
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('switch', { name: 'Enabled' }).uncheck();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Default value').fill('Nordkap');

    await form.getByLabel('How many conditions must match').selectOption('any');
    await form.getByRole('button', { name: 'Add condition' }).click();
    const first = form.getByRole('group', { name: /^Condition 1/ });
    await first.getByLabel('Field').selectOption({ label: 'Families' });
    await first.getByRole('checkbox', { name: 'Apparel' }).check();
    await form.getByRole('button', { name: 'Add condition' }).click();
    const second = form.getByRole('group', { name: /^Condition 2/ });
    await second.getByLabel('Field').selectOption({ label: 'Colour' });
    await expect(second.getByLabel('Test')).toHaveValue('any_of');
    await second.getByRole('checkbox').first().check();
    await form.getByRole('button', { name: 'Try on records' }).click();
    await form.getByRole('button', { name: 'Create rule' }).click();

    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText(/any of: in family Apparel or Colour is/);
    await row.getByRole('link', { name: 'Any of these' }).click();
    await expect(form.getByLabel('How many conditions must match')).toHaveValue('any');
    await expect(first.getByRole('checkbox', { name: 'Apparel' })).toBeChecked();
    await expect(second.getByRole('checkbox', { checked: true })).toHaveCount(1);
  } finally {
    await deleteRules(page, code);
  }
});

// Not saved, so that the prices of other tests are left alone
test('tries a calculated price in the currency chosen on the rule', async ({ page }) => {
  await page.goto('/default/rules');
  await page.getByRole('button', { name: 'New rule' }).click();
  const form = page.getByRole('main');
  await form.getByLabel('Name', { exact: true }).fill('Calculated price');
  await form.getByLabel('Code', { exact: true }).fill('e2e_price');
  await form.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await form.getByRole('combobox', { name: 'Action' }).click();
  await page.getByRole('option', { name: 'Calculate a number or price' }).click();

  // The currencies the attribute accepts are offered, with the first one chosen
  await form.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'List price', exact: true }).click();
  const currency = form.getByRole('combobox', { name: 'Currency to write' });
  await expect(currency).toHaveText('EUR');
  await currency.click();
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText(['EUR', 'SEK', 'USD']);
  await page.getByRole('option', { name: 'SEK' }).click();
  await expect(currency).toHaveText('SEK');

  // An attribute that accepts any currency lets it be typed
  await form.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'Cost price', exact: true }).click();
  await form.getByLabel('Formula').fill('9.99 * 1.25');
  await expect(form.getByRole('button', { name: 'Try on records' })).toBeDisabled();
  await form.getByLabel('Currency to write').fill('eur');
  await form.getByRole('button', { name: 'Try on records' }).click();
  await expect(form.getByRole('row', { name: /Cost price.*12\.49 EUR/ }).first()).toBeVisible();
});
