import { expect, type Locator, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDecideRunJob } from '../../../server/src/domain/changeRequests/decideRunJob';
import { createRuleProposalEvaluator } from '../../../server/src/domain/rules/ruleProposalEvaluator';
import { createApplyRuleJob } from '../../../server/src/domain/rules/rulesJob';
import { e2eEnv } from '../support/env';

const base = '/api/workspaces/default';

// Without transitions, so that the long attribute list is not clicked while it is still opening
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const choose = async (condition: Locator, label: 'Field' | 'Test', option: string) => {
  await condition.getByRole('combobox', { name: label }).click();
  await condition.page().getByRole('option', { name: option, exact: true }).click();
};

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
    await form.getByRole('button', { name: 'Activate' }).click();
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
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    // Being empty needs no value; what a condition is about can be changed, which keeps its test
    const condition = form.getByRole('group', { name: /^Condition 1/ });
    await choose(condition, 'Field', 'Brand');
    await expect(condition).toHaveAccessibleName('Condition 1: Brand');
    await choose(condition, 'Test', 'Is empty');
    await expect(condition.getByLabel('Value to match')).toHaveCount(0);
    await expect(form.getByRole('button', { name: 'Activate' })).toBeEnabled();
    await choose(condition, 'Field', 'VAT rate (%)');
    await expect(condition.getByRole('combobox', { name: 'Test' })).toHaveText('Is empty');
    await choose(condition, 'Test', 'Equals');
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    await condition.getByLabel('Value to match').fill('99');
    await form.getByRole('button', { name: 'Try on records' }).click();
    await expect(form.getByText('There are no records the rule applies to.')).toBeVisible();
    await form.getByRole('button', { name: 'Activate' }).click();
    await expect(page.getByRole('row', { name: /No brand yet.*equals 99/ })).toBeVisible();

    const row = page.getByRole('row', { name: new RegExp(code) });
    await row.getByRole('link', { name: 'No brand yet' }).click();
    await expect(page).toHaveURL(new RegExp(`/rules/${code}/edit$`));
    await expect(form.getByLabel('Code', { exact: true })).not.toBeEditable();
    await expect(form.getByLabel('Value to match')).toHaveValue('99');
    await form.getByRole('button', { name: 'Remove condition 1: VAT rate (%)' }).click();
    await expect(form.getByLabel('Value to match')).toHaveCount(0);
    await form.getByRole('button', { name: 'Pause' }).click();
    await expect(form.getByText('Paused', { exact: true })).toBeVisible();
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page).toHaveURL(/\/rules$/);
    await expect(row).toContainText('Paused');
    await expect(row).not.toContainText('equals 99');

    await row.getByRole('button', { name: 'Actions for No brand yet' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
  } finally {
    await deleteRules(page, code);
  }
});

test('limits a rule by part of a text and by how many values there are', async ({ page }) => {
  const code = `e2e_contains_${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('Merino');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Default value').fill('Nordkap');

    await form.getByRole('button', { name: 'Add condition' }).click();
    const text = form.getByRole('group', { name: /^Condition 1/ });
    await choose(text, 'Field', 'Name');
    await choose(text, 'Test', 'Contains');
    await text.getByLabel('Text to look for').fill('me');
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    await text.getByLabel('Text to look for').fill('merino');
    // The opposite asks for the same text
    await choose(text, 'Test', 'Does not contain');
    await expect(text.getByLabel('Text to look for')).toHaveValue('merino');

    await form.getByRole('button', { name: 'Add condition' }).click();
    const number = form.getByRole('group', { name: /^Condition 2/ });
    await choose(number, 'Field', 'Made of');
    await choose(number, 'Test', 'Number of values at least');
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    await number.getByLabel('Number of values', { exact: true }).fill('3');
    await number.getByLabel('Number of values', { exact: true }).blur();
    await expect(form.getByRole('button', { name: 'Activate' })).toBeEnabled();
    await form.getByRole('button', { name: 'Save draft' }).click();

    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText('Name does not contain “merino”');
    await expect(row).toContainText('Made of has at least 3 values');
    await row.getByRole('link', { name: 'Merino' }).click();
    await expect(text.getByLabel('Text to look for')).toHaveValue('merino');
    await expect(number.getByLabel('Number of values', { exact: true })).toHaveValue('3');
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
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Default value').fill('Nordkap');

    const match = form.getByRole('radiogroup', { name: 'How many conditions must match' });
    await match.getByRole('radio', { name: 'any' }).check();
    await form.getByRole('button', { name: 'Add condition' }).click();
    const first = form.getByRole('group', { name: /^Condition 1/ });
    await choose(first, 'Field', 'Families');
    await first.getByRole('checkbox', { name: 'Apparel' }).check();
    await form.getByRole('button', { name: 'Add condition' }).click();
    const second = form.getByRole('group', { name: /^Condition 2/ });
    await choose(second, 'Field', 'Colour');
    await expect(second.getByRole('combobox', { name: 'Test' })).toHaveText('Is any of');
    await second.getByRole('checkbox').first().check();
    await form.getByRole('button', { name: 'Try on records' }).click();
    await form.getByRole('button', { name: 'Save draft' }).click();

    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText(/any of: in family Apparel or Colour is/);
    await row.getByRole('link', { name: 'Any of these' }).click();
    await expect(match.getByRole('radio', { name: 'any' })).toBeChecked();
    await expect(first.getByRole('checkbox', { name: 'Apparel' })).toBeChecked();
    await expect(second.getByRole('checkbox', { checked: true })).toHaveCount(1);
  } finally {
    await deleteRules(page, code);
  }
});

test('says where conditions are read when a preview finds no records', async ({ page }) => {
  await page.goto('/default/rules/new');
  const form = page.getByRole('main');
  await form.getByLabel('Name', { exact: true }).fill('Read where it runs');
  await form.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await form.getByRole('button', { name: 'Add condition' }).click();
  const condition = form.getByRole('group', { name: /^Condition 1/ });
  await choose(condition, 'Field', 'Name');
  await choose(condition, 'Test', 'Equals');
  await condition.getByLabel('Value to match').fill('No record is called this');
  await form.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'Short description', exact: true }).click();
  // A new rule is for every language and channel
  for (const group of ['Languages', 'Channels']) {
    const scopes = form.getByRole('group', { name: group, exact: true }).getByRole('checkbox');
    await expect(scopes.first()).toBeChecked();
    await expect(scopes.last()).toBeChecked();
  }
  await form.getByLabel('Default value').fill('Text');
  await form.getByRole('button', { name: 'Try on records' }).click();
  await expect(form.getByText('There are no records the rule applies to.')).toBeVisible();
  await expect(form.getByText(/Conditions on Name only look at the value in/)).toBeVisible();
});

// Not saved either
test('counts what a rule would do and says why a chosen record does not match', async ({
  page
}) => {
  await page.goto('/default/rules/new');
  const form = page.getByRole('main');
  await form.getByLabel('Name', { exact: true }).fill('Dry run');
  await form.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await form.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'Brand', exact: true }).click();
  await form.getByLabel('Default value').fill('Nordkap');
  await form.getByRole('button', { name: 'Try on records' }).click();
  const totals = form.getByRole('region', { name: 'All records' });
  await expect(totals.getByText(/records of the type are counted/)).toBeVisible({
    timeout: 30_000
  });
  await expect(totals.getByText('Records that match')).toBeVisible();
  await expect(
    totals
      .getByRole('list', { name: 'Why values are skipped' })
      .getByText(/Already has a value/)
      .first()
  ).toBeVisible();

  // Changing the rule takes the counts away, as they are of another rule
  await form.getByRole('button', { name: 'Add condition' }).click();
  const condition = form.getByRole('group', { name: /^Condition 1/ });
  await choose(condition, 'Field', 'GTIN');
  await choose(condition, 'Test', 'Equals');
  await condition.getByLabel('Value to match').fill('No such code');
  await expect(totals).toHaveCount(0);

  const entities = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    code: string;
  }[];
  const product = entities.find(({ code }) => code === 'product')!;
  const found = (await (
    await page.request.get(`${base}/entities?entity_type_id=${product.id}`)
  ).json()) as { id: string }[] | { items: { id: string }[] };
  const [record] = Array.isArray(found) ? found : found.items;
  await form.getByRole('button', { name: 'Test on one record' }).click();
  await form.getByLabel('Record to try').fill(record!.id);
  await form.getByRole('list', { name: 'Matching records' }).getByRole('button').first().click();
  await expect(form.getByText(/does not match\. These conditions fail/)).toBeVisible();
  await expect(
    form.getByRole('list', { name: 'Conditions that fail' }).getByText(/GTIN.*No such code/)
  ).toBeVisible();
});

test('stops counting when asked to, and when the rule is changed', async ({ page }) => {
  let asked = 0;
  // Answers that never finish, so that there is time to stop
  await page.route('**/rules/preview/totals', async route => {
    asked++;
    await new Promise(resolve => setTimeout(resolve, 300));
    const json = {
      problem: null,
      action_problems: [],
      restricted: false,
      total: 1_000_000,
      done: 25,
      next: `after-${asked}`,
      matched: 20,
      set: 10,
      removed: 0,
      errors: 0,
      unpaired: [],
      unpaired_truncated: false,
      skipped: [{ reason: 'has_value', source: 'ui', count: 10 }]
    };
    // The page may have given up on it
    await route.fulfill({ json }).catch(() => undefined);
  });
  await page.goto('/default/rules/new');
  const form = page.getByRole('main');
  await form.getByLabel('Name', { exact: true }).fill('Stopped');
  await form.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await form.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'Brand', exact: true }).click();
  await form.getByLabel('Default value').fill('Nordkap');
  const start = form.getByRole('button', { name: 'Try on records' });
  const stop = form.getByRole('button', { name: 'Stop counting' });
  const settled = async () => {
    const before = asked;
    await page.waitForTimeout(800);
    expect(asked).toBe(before);
  };

  await start.click();
  await expect.poll(() => asked).toBeGreaterThan(2);
  await stop.click();
  await expect(form.getByText(/^Stopped after \d+ of 1,000,000 records/)).toBeVisible();
  await expect(stop).toHaveCount(0);
  await settled();

  await start.click();
  await expect(stop).toBeVisible();
  await form.getByLabel('Default value').fill('Sydkap');
  await expect(form.getByRole('region', { name: 'All records' })).toHaveCount(0);
  await settled();
});

// Not saved, so that the texts of other tests are left alone
test('copies each language from itself with one rule', async ({ page }) => {
  await page.goto('/default/rules/new');
  const form = page.getByRole('main');
  await form.getByLabel('Name', { exact: true }).fill('Short from name');
  await form.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await form.getByRole('button', { name: 'Add condition' }).click();
  const condition = form.getByRole('group', { name: /^Condition 1/ });
  await choose(condition, 'Field', 'Name');
  await choose(condition, 'Test', 'Is not empty');
  await form.getByRole('combobox', { name: 'Action' }).click();
  await page.getByRole('option', { name: 'Copy a value' }).click();

  // What has no languages cannot follow a condition on what has
  await form.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'Brand', exact: true }).click();
  await expect(form.getByText('Brand does not vary by language')).toBeVisible();
  await expect(form.getByRole('alert')).toContainText('Name: varies by language or channel');

  await form.getByRole('combobox', { name: 'Attribute to write' }).click();
  await page.getByRole('option', { name: 'Short description', exact: true }).click();
  await expect(form.getByRole('alert')).toHaveCount(0);
  await form.getByRole('combobox', { name: 'Copy from' }).click();
  await page.getByRole('option', { name: 'Name', exact: true }).click();
  await expect(form.getByRole('combobox', { name: 'From language' })).toHaveText(
    'Same as the rule'
  );
  await form.getByText('Everything', { exact: true }).click();
  await form.getByRole('button', { name: 'Try on records' }).click();
  await expect(form.getByText(/^Records tried: [1-9]/)).toBeVisible();
  for (const language of ['English', 'Swedish']) {
    await expect(
      form.getByRole('row', { name: new RegExp(`Short description · ${language}`) }).first()
    ).toBeVisible();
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

test('writes several attributes with one rule, each building on those above it', async ({
  page
}) => {
  const code = `e2e_several_${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('Several at once');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    // Saved as a draft, so that the records of other tests are left alone

    const first = form.getByRole('group', { name: /^Action 1/ });
    const second = form.getByRole('group', { name: /^Action 2/ });
    const pick = async (action: Locator, label: string, option: string) => {
      await action.getByRole('combobox', { name: label, exact: true }).click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    await pick(first, 'Attribute to write', 'Brand');
    await first.getByLabel('Default value').fill('Nordkap');
    await form.getByRole('button', { name: 'Add action' }).click();
    // The new action is where the user goes on, and it keeps the rule from being saved
    await expect(second.getByRole('combobox', { name: 'Action', exact: true })).toBeFocused();
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    await pick(second, 'Action', 'Build text from other values');
    await second.getByRole('combobox', { name: 'Attribute to write' }).click();
    await expect(page.getByRole('option', { name: 'Brand', exact: true })).toHaveCount(0);
    await page.getByRole('option', { name: 'Short description', exact: true }).click();
    await second.getByLabel('Template').fill('By {brand}');
    await expect(first.getByText('Brand does not vary by language')).toBeVisible();
    await form.getByText('Everything', { exact: true }).click();

    await form.getByRole('button', { name: 'Try on records' }).click();
    await expect(form.getByRole('row', { name: /Short description.*By / }).first()).toBeVisible();

    // What it reads would now be written after it
    await form.getByRole('button', { name: 'Move up Action 2: Short description' }).click();
    await expect(first).toHaveAccessibleName('Action 1: Short description');
    await expect(
      form.getByRole('button', { name: 'Move down Action 1: Short description' })
    ).toBeFocused();
    await form.getByRole('button', { name: 'Activate' }).click();
    await expect(first.getByText(/which action 2 writes; move it below/)).toBeVisible();
    await form.getByRole('button', { name: 'Move down Action 1: Short description' }).click();
    await expect(form.getByText(/which action 2 writes/)).toHaveCount(0);
    await form.getByRole('button', { name: 'Save draft' }).click();

    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText('Brand, Short description');
    await row.getByRole('link', { name: 'Several at once' }).click();
    await expect(second.getByLabel('Template')).toHaveValue('By {brand}');
    await form.getByRole('button', { name: 'Remove Action 1: Brand' }).click();
    await expect(form.getByRole('button', { name: 'Add action' })).toBeFocused();
    await expect(first).toHaveAccessibleName('Action 1: Short description');
    await expect(second).toHaveCount(0);
    await form.getByRole('button', { name: 'Save draft' }).click();
    await expect(row).not.toContainText('Brand, Short description');
  } finally {
    await deleteRules(page, code);
  }
});

// Saved as a draft and removed afterwards, so that the records of other tests are left alone
test('joins a list within a length, and says where a template cannot be read', async ({ page }) => {
  const code = `e2e_terms_${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('Search terms');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('combobox', { name: 'Action', exact: true }).click();
    await page.getByRole('option', { name: 'Build text from other values' }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Short description', exact: true }).click();
    await form.getByText('Everything', { exact: true }).click();

    const template = form.getByLabel('Template');
    await template.fill('Made of {join(material)}');
    await expect(form.getByRole('alert')).toContainText('at character 23');
    await template.fill('Made of {nutrition}');
    await expect(form.getByRole('alert')).toContainText('{nutrition[0].nutrient}');
    await template.fill('Made of {join(material, " and ")}');
    await expect(form.getByRole('alert')).toHaveCount(0);

    const limit = form.getByLabel('Maximum length');
    await limit.fill('0');
    await expect(form.getByRole('alert')).toContainText('whole number');
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    await limit.fill('10');
    await form.getByRole('combobox', { name: 'Counted in' }).click();
    await page.getByRole('option', { name: 'Bytes', exact: true }).click();
    await form.getByRole('button', { name: 'Try on records' }).click();
    await expect(
      form.getByRole('row', { name: /Short description.*Made of$/ }).first()
    ).toBeVisible();

    await form.getByRole('button', { name: 'Save draft' }).click();
    await page
      .getByRole('row', { name: new RegExp(code) })
      .getByRole('link', { name: 'Search terms' })
      .click();
    await expect(limit).toHaveValue('10');
    await expect(form.getByRole('combobox', { name: 'Counted in' })).toHaveText('Bytes');
  } finally {
    await deleteRules(page, code);
  }
});

// Only for records with a VAT rate no other test uses, and removed afterwards
test('overwrites a value set by hand, which can be restored from the history', async ({ page }) => {
  const code = `e2e_overwrite_${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('Brand from VAT');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('button', { name: 'Add condition' }).click();
    const condition = form.getByRole('group', { name: /^Condition 1/ });
    await choose(condition, 'Field', 'VAT rate (%)');
    await choose(condition, 'Test', 'Equals');
    await condition.getByLabel('Value to match').fill('98');
    await form.getByRole('combobox', { name: 'Action', exact: true }).click();
    await page.getByRole('option', { name: 'Build text from other values' }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Template').fill('House {vat_rate}');

    const overwrite = form.getByRole('radiogroup', { name: 'Overwrite' });
    await expect(overwrite.getByRole('radio')).toHaveCount(3);
    await expect(overwrite.getByRole('radio', { name: 'Its own values' })).toBeChecked();
    await expect(form.getByText(/take precedence over rules/)).toHaveCount(0);
    await overwrite.getByRole('radio', { name: 'Everything' }).check();
    await expect(
      form.getByText(/^Brand: these sources take precedence.*Set by hand/)
    ).toBeVisible();
    await form.getByRole('button', { name: 'Activate' }).click();
    await expect(page.getByRole('row', { name: new RegExp(code) })).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(`E2E Overwrite ${Date.now()}`);
    await page.getByLabel('Brand', { exact: true }).fill('By hand');
    await page.getByRole('button', { name: 'Create record' }).click();
    const sections = page.getByRole('navigation', { name: 'Record sections' });
    await expect(sections).toBeVisible();
    const brand = page.getByLabel('Brand', { exact: true });
    await expect(brand).toHaveValue('By hand');
    await page.getByLabel('VAT rate (%)', { exact: true }).fill('98');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(brand).toHaveValue('House 98');

    await sections.getByRole('link', { name: 'History' }).click();
    const rows = page.getByRole('list', { name: /^Versions/ }).getByRole('listitem');
    await expect(rows).toHaveCount(2);
    await rows.nth(1).getByRole('button').click();
    const details = page.getByRole('region', { name: 'Version details' });
    // One for the value of the rule, and one for the value it replaced
    const restore = details.getByRole('button', { name: 'Restore old value: Brand' });
    await expect(restore).toHaveCount(2);
    await restore.last().click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('It returns to “By hand”');
    await confirm.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(rows).toHaveCount(3);
    await sections.getByRole('link', { name: 'Content' }).click();
    await expect(brand).toHaveValue('By hand');
  } finally {
    await deleteRules(page, code);
  }
});

/** Runs the jobs that wait, and works out the proposals of rules */
const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const definitions = [createApplyRuleJob(db), createDecideRunJob(db)];
  const jobTypes = definitions.map(({ type }) => type);
  const server = createJobServer({
    db,
    definitions,
    id: 'rules-e2e',
    name: 'Rules test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    // The tests before this one leave the jobs of the rules they deleted
    const waits = async () =>
      (await db.jobs.listRuns({ status: 'queued', limit: 100, offset: 0 })).items.some(
        ({ job_type }) => jobTypes.includes(job_type)
      );
    while (await waits()) {
      await server.poll();
      await server.idle();
    }
    const evaluator = createRuleProposalEvaluator({ db, pollIntervalMs: 5 });
    while ((await evaluator.tick()) > 0);
  } finally {
    await db.core.close();
  }
};

// Only for records with a VAT rate no other test uses, and removed afterwards
test('proposes a value, which keeps the rule as its source once approved', async ({ page }) => {
  const code = `e2e_propose_${Date.now()}`;
  const ruleName = `Proposed brand ${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill(ruleName);
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('button', { name: 'Add condition' }).click();
    const condition = form.getByRole('group', { name: /^Condition 1/ });
    await choose(condition, 'Field', 'VAT rate (%)');
    await choose(condition, 'Test', 'Equals');
    await condition.getByLabel('Value to match').fill('97');
    await form.getByRole('combobox', { name: 'Action', exact: true }).click();
    await page.getByRole('option', { name: 'Build text from other values' }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Template').fill('House {vat_rate}');
    const output = form.getByRole('radiogroup', { name: 'Output' });
    await expect(output.getByRole('radio', { name: 'Write directly' })).toBeChecked();
    await output.getByRole('radio', { name: 'Propose for review' }).check();
    await form.getByRole('button', { name: 'Activate' }).click();
    await expect(page.getByRole('row', { name: new RegExp(code) })).toContainText('Proposes');

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(`E2E Propose ${Date.now()}`);
    await page.getByRole('button', { name: 'Create record' }).click();
    await expect(page.getByRole('navigation', { name: 'Record sections' })).toBeVisible();
    await page.getByLabel('VAT rate (%)', { exact: true }).fill('97');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    const record = page.url();
    const brand = page.getByLabel('Brand', { exact: true });
    await expect(brand).toHaveValue('');
    await runJobs();

    await page.goto('/default/changes');
    const entry = page
      .getByRole('list', { name: 'Proposed by rules, bulk actions and imports' })
      .getByRole('listitem')
      .filter({ hasText: ruleName });
    await expect(entry).toContainText('1 request waits for you');
    await entry.getByRole('button', { name: 'Review' }).click();
    await expect(page).toHaveURL(new RegExp(`rule=${code}`));
    await expect(page.getByText(`Rule: ${ruleName}`).first()).toBeVisible();
    await page.getByRole('button', { name: 'Approve all' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve 1 request' }).click();
    await expect(page).toHaveURL(/\/jobs/);
    await runJobs();

    await page.goto(record);
    await expect(brand).toHaveValue('House 97');
    const id = new URL(record).pathname.split('/').at(-1);
    const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
      id: string;
      code: string;
    }[];
    const brandId = attributes.find(attribute => attribute.code === 'brand')!.id;
    const value = await page.request.get(`${base}/entities/${id}/values/${brandId}/*/*/*`);
    expect(await value.json()).toMatchObject({
      provenance: { source: `rule:${code}`, actor: { name: expect.any(String) } }
    });
  } finally {
    await deleteRules(page, code);
  }
});

test('saves an unfinished draft, activates it, and shows the records it had errors on', async ({
  page
}) => {
  const code = `e2e_draft_${Date.now()}`;
  const title = `E2E Draft ${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    const saveDraft = form.getByRole('button', { name: 'Save draft' });
    const activate = form.getByRole('button', { name: 'Activate' });
    await expect(saveDraft).toBeDisabled();
    await form.getByLabel('Name', { exact: true }).fill('Half done');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('button', { name: 'Add condition' }).click();
    const condition = form.getByRole('group', { name: /^Condition 1/ });
    await choose(condition, 'Field', 'VAT rate (%)');
    await choose(condition, 'Test', 'Equals');
    await expect(activate).toBeDisabled();
    await saveDraft.click();

    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText('Draft');
    await row.getByRole('link', { name: 'Half done' }).click();
    await expect(form.getByText(/^Last changed by /)).toBeVisible();
    await expect(condition).toHaveAccessibleName('Condition 1: VAT rate (%)');
    await condition.getByLabel('Value to match').fill('96');
    await form.getByRole('combobox', { name: 'Action', exact: true }).click();
    await page.getByRole('option', { name: 'Calculate a number or price' }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'List price', exact: true }).click();
    await form.getByLabel('Formula').fill('{vat_rate} / 0');

    const idOf = async (path: string, wanted: string) =>
      (
        (await (await page.request.get(`${base}/${path}`)).json()) as { id: string; code: string }[]
      ).find(item => item.code === wanted)!.id;
    const product = await idOf('entity-types', 'product');
    const value = async (attribute: string, of: unknown, locale = '*') => ({
      attribute_id: await idOf('attributes', attribute),
      locale,
      channel: '*',
      value: of
    });
    const created = await page.request.post(`${base}/entities`, {
      data: {
        entity_type_id: product,
        values: [await value('name', title, 'en'), await value('vat_rate', 96)]
      }
    });
    expect(created.ok()).toBe(true);

    await activate.click();
    await expect(row).toContainText('Active');
    await expect(row).toContainText('Waiting to run');
    await runJobs();
    const errors = row.getByRole('button', { name: '1 record with errors' });
    await errors.click();
    const dialog = page.getByRole('dialog', { name: 'Records with errors' });
    await expect(dialog).toContainText('Division by zero');
    await dialog.getByRole('button', { name: 'Close' }).click();

    await row.getByRole('button', { name: 'Actions for Half done' }).click();
    await page.getByRole('menuitem', { name: 'Pause' }).click();
    await expect(row).toContainText('Paused');
    await row.getByRole('button', { name: 'Actions for Half done' }).click();
    await page.getByRole('menuitem', { name: 'Resume' }).click();
    await expect(row).toContainText('Active');
    await runJobs();
    await errors.click();
    await dialog.getByRole('link', { name: title }).click();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue(title);
  } finally {
    await deleteRules(page, code);
  }
});

test('runs a manual rule when asked to, and not when it is saved', async ({ page }) => {
  const code = `e2e_manual_${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('Brand by hand');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('button', { name: 'Add condition' }).click();
    const condition = form.getByRole('group', { name: /^Condition 1/ });
    await choose(condition, 'Field', 'VAT rate (%)');
    await choose(condition, 'Test', 'Equals');
    await condition.getByLabel('Value to match').fill('94');
    await form.getByRole('combobox', { name: 'Action', exact: true }).click();
    await page.getByRole('option', { name: 'Build text from other values' }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Brand', exact: true }).click();
    await form.getByLabel('Template').fill('House {vat_rate}');

    const runs = form.getByRole('radiogroup', { name: 'Runs' });
    await expect(runs.getByRole('radio', { name: 'When inputs change' })).toBeChecked();
    await runs.getByRole('radio', { name: 'Nightly' }).check();
    await expect(form.getByText(/every night at .*can be out of date/)).toBeVisible();
    await runs.getByRole('radio', { name: 'Manually' }).check();
    await expect(form.getByText(/chooses Run now.*can be out of date/)).toBeVisible();
    await form.getByRole('button', { name: 'Activate' }).click();
    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText('Manually');

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(`E2E Manual ${Date.now()}`);
    await page.getByRole('button', { name: 'Create record' }).click();
    await expect(page.getByRole('navigation', { name: 'Record sections' })).toBeVisible();
    await page.getByLabel('VAT rate (%)', { exact: true }).fill('94');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await runJobs();
    await page.reload();
    const brand = page.getByLabel('Brand', { exact: true });
    await expect(page.getByLabel('VAT rate (%)', { exact: true })).toHaveValue('94');
    await expect(brand).toHaveValue('');
    const record = page.url();

    await page.goto(`/default/rules/${code}/edit`);
    const runNow = form.getByRole('button', { name: 'Run now' });
    await expect(runNow).toBeEnabled();
    // It runs as it is saved
    await form.getByLabel('Name', { exact: true }).fill('Changed');
    await expect(runNow).toBeDisabled();
    await form.getByLabel('Name', { exact: true }).fill('Brand by hand');
    await runNow.click();
    await expect(form.getByText('Waiting to run')).toBeVisible();
    await expect(runNow).toBeDisabled();
    await runJobs();
    await expect(runNow).toBeEnabled();
    await page.goto(record);
    await expect(brand).toHaveValue('House 94');
  } finally {
    await deleteRules(page, code);
  }
});

test('checks values for a channel, and is content once the value is there', async ({ page }) => {
  const stamp = Date.now();
  const code = `e2e_check_${stamp}`;
  const title = `E2E Check ${stamp}`;
  const message = 'Say which brand it is';
  const readIn = async <T>(path: string) =>
    (await (await page.request.get(`${base}/${path}`)).json()) as T;
  const idOf = async (path: string, wanted: string) =>
    (await readIn<{ id: string; code: string }[]>(path)).find(item => item.code === wanted)!.id;
  const channel = `e2e_check_${stamp}`;
  const made = await page.request.post(`${base}/channels`, {
    data: { code: channel, label: 'Checked shop', locale_codes: [] }
  });
  expect(made.ok()).toBe(true);
  try {
    const at = { locale: '*', channel: '*' };
    const created = await page.request.post(`${base}/entities`, {
      data: {
        entity_type_id: await idOf('entity-types', 'product'),
        values: [
          { attribute_id: await idOf('attributes', 'name'), ...at, locale: 'en', value: title },
          // One that no other test uses
          { attribute_id: await idOf('attributes', 'vat_rate'), ...at, value: 95 }
        ]
      }
    });
    expect(created.ok()).toBe(true);

    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByRole('radio', { name: 'Check values' }).check();
    await form.getByLabel('Name', { exact: true }).fill('Has a brand');
    await form.getByLabel('Code', { exact: true }).fill(code);
    const channels = form.getByRole('group', { name: 'Channels' });
    await channels.getByRole('button', { name: 'Clear' }).click();
    await channels.getByRole('checkbox', { name: 'Checked shop' }).check();
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();

    const when = form.getByRole('region', { name: 'When' });
    await when.getByRole('button', { name: 'Add condition' }).click();
    const about = when.getByRole('group', { name: /^Condition 1/ });
    await choose(about, 'Field', 'VAT rate (%)');
    await choose(about, 'Test', 'Equals');
    await about.getByLabel('Value to match').fill('95');
    const mustHold = form.getByRole('region', { name: 'Must hold' });
    await mustHold.getByRole('button', { name: 'Add condition' }).click();
    const required = mustHold.getByRole('group', { name: /^Condition 1/ });
    await choose(required, 'Field', 'Brand');
    await choose(required, 'Test', 'Is not empty');
    await form.getByRole('radio', { name: 'Block', exact: true }).check();
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    await form.getByLabel('Message').fill(message);

    await form.getByRole('button', { name: 'Try on records' }).click();
    const totals = form.getByRole('region', { name: 'All records' });
    await expect(totals.getByText(/records of the type are counted/)).toBeVisible({
      timeout: 30_000
    });
    await expect(totals).toContainText(/Records that match\s*1/);
    await expect(totals).toContainText(/Records that fail\s*1/);
    await expect(totals).toContainText(/Of those, already live\s*0/);
    const failing = form.getByRole('region', { name: 'Preview' }).getByRole('table');
    await expect(failing).toContainText(title);
    await expect(failing.getByRole('row', { name: /Checked shop.*Brand.*No/ })).toBeVisible();

    await form.getByRole('button', { name: 'Activate' }).click();
    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText('Check · Block');

    const { id } = (await created.json()) as { id: string };
    const product = await idOf('entity-types', 'product');
    await page.goto(`/default/catalog/${product}/${id}?tab=readiness`);
    const shop = page
      .getByRole('navigation', { name: 'Channels' })
      .getByRole('button', { name: /Checked shop/ });
    await shop.click();
    const issue = page.getByRole('listitem').filter({ hasText: message });
    await expect(issue).toContainText('From the rule Has a brand.');
    await expect(issue.getByRole('link', { name: 'Open rule' })).toHaveAttribute(
      'href',
      new RegExp(`/rules/${code}/edit$`)
    );
    await issue.getByRole('link', { name: 'Edit value' }).click();
    // Also among what needs attention on the record itself
    await expect(page.getByRole('region', { name: 'Needs attention' })).toContainText(message);
    await page.getByLabel('Brand', { exact: true }).fill('Nordkap');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText(message)).toHaveCount(0);
    await page
      .getByRole('navigation', { name: 'Record sections' })
      .getByRole('link', { name: /^Readiness/ })
      .click();
    await shop.click();
    await expect(shop).toHaveAttribute('aria-current', 'true');
    await expect(page.getByText(message)).toHaveCount(0);

    // What it is stays as it was once activated
    await page.goto(`/default/rules/${code}/edit`);
    await expect(form.getByLabel('Message')).toHaveValue(message);
    await expect(form.getByRole('radio', { name: 'Check values' })).toBeChecked();
    await expect(form.getByRole('radio', { name: 'Check values' })).toBeDisabled();
    await expect(form.getByRole('radio', { name: 'Write values' })).toBeDisabled();
  } finally {
    await deleteRules(page, code);
    await page.request.delete(`${base}/channels/${channel}`);
  }
});

test('looks values up in a table that is pasted, and lists those without a pair', async ({
  page
}) => {
  const code = `e2e_table_${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    const pick = async (label: string, option: string) => {
      await form.getByRole('combobox', { name: label, exact: true }).click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    await form.getByLabel('Name', { exact: true }).fill('Carton by brand');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await pick('Entity type', 'Product');
    await pick('Action', 'Look up in a table');
    await pick('Attribute to write', 'Items per carton');
    await pick('Look up', 'Brand');

    await form.getByRole('button', { name: 'Paste from spreadsheet' }).click();
    const dialog = page.getByRole('dialog', { name: 'Paste from spreadsheet' });
    await dialog
      .getByLabel('Copied cells')
      .fill('Brand\tItems per carton\nE2E one\t12\nE2E two\tmany\n');
    await expect(dialog.getByText('Pairs read: 1 · Rows left out: 1')).toBeVisible();
    await expect(
      dialog.getByText('Row 3: “many” is not a value of Items per carton')
    ).toBeVisible();
    await dialog.getByRole('button', { name: 'Add pairs' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(form.getByLabel('Brand, pair 1')).toHaveValue('E2E one');
    await expect(form.getByLabel('Items per carton, pair 1')).toHaveValue('12');

    // A row that is not whole, or there twice, keeps the rule from being saved
    const activate = form.getByRole('button', { name: 'Activate' });
    await expect(activate).toBeEnabled();
    await form.getByRole('button', { name: 'Add pair' }).click();
    await form.getByLabel('Brand, pair 2').fill('e2e ONE');
    await expect(form.getByText('The same value is in more than one pair: 1, 2.')).toBeVisible();
    await expect(activate).toBeDisabled();
    await form.getByRole('button', { name: 'Remove pair 2' }).click();

    await form.getByRole('button', { name: 'Try on records' }).click();
    const unpaired = form.getByRole('region', { name: 'Values of Brand without a pair' });
    await expect(unpaired.getByRole('listitem').first()).toBeVisible();
    await expect(form.getByText(/records of the type are counted/)).toBeVisible();
    await unpaired.getByRole('button', { name: 'Add to table' }).click();
    await expect(form.getByLabel('Brand, pair 1')).not.toHaveValue('E2E one');
    await expect(form.getByText(/Pairs that still lack a value on one side/)).toBeVisible();
    await expect(activate).toBeDisabled();

    // Half a table can be kept in a draft
    await form.getByRole('button', { name: 'Save draft' }).click();
    const row = page.getByRole('row', { name: new RegExp(code) });
    await expect(row).toContainText('Look up in a table');
    await row.getByRole('link', { name: 'Carton by brand' }).click();
    await expect(form.getByLabel('Brand, pair 2')).toBeVisible();

    // Several cells pasted in the table open the same dialog
    await form.getByLabel('Brand, pair 1').evaluate(input => {
      const data = new DataTransfer();
      data.setData('text', 'E2E three\t6');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
    await expect(dialog.getByLabel('Copied cells')).toHaveValue('E2E three\t6');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
  } finally {
    await deleteRules(page, code);
  }
});

test('sets a default for each language, and names those without one', async ({ page }) => {
  const code = `e2e_languages_${Date.now()}`;
  try {
    await page.goto('/default/rules/new');
    const form = page.getByRole('main');
    await form.getByLabel('Name', { exact: true }).fill('Text for each language');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByRole('combobox', { name: 'Attribute to write' }).click();
    await page.getByRole('option', { name: 'Short description', exact: true }).click();
    await form.getByText('Each language', { exact: true }).click();
    const english = form.getByRole('textbox', { name: 'English', exact: true });
    await expect(form.getByRole('textbox', { name: 'Swedish (Sweden)' })).toBeVisible();
    await expect(form.getByRole('button', { name: 'Activate' })).toBeDisabled();
    await english.fill('Coming soon');
    await expect(
      form.getByText(/^No value for Swedish .*: nothing is written there\.$/)
    ).toBeVisible();
    await form.getByRole('button', { name: 'Try on records' }).click();
    await expect(form.getByText(/records of the type are counted/)).toBeVisible();
    await form.getByRole('button', { name: 'Activate' }).click();

    await page
      .getByRole('row', { name: new RegExp(code) })
      .getByRole('link', { name: 'Text for each language' })
      .click();
    await expect(english).toHaveValue('Coming soon');
  } finally {
    await deleteRules(page, code);
  }
});

test('sets a default for a catalog from its page, for the records in it', async ({ page }) => {
  const stamp = Date.now();
  const code = `e2e_terms_${stamp}`;
  const label = `Return policy ${stamp}`;
  const get = async <T>(path: string) =>
    (await (await page.request.get(`${base}${path}`)).json()) as T;
  const make = async (path: string, data: object) => {
    const response = await page.request.post(`${base}${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as { id: string };
  };
  const type = (
    await get<{ id: string; code: string; base_group_ids: string[] }[]>('/entity-types')
  ).find(one => one.code === 'product')!;
  const attribute = await make('/attributes', {
    code,
    label,
    type: 'text',
    config: {},
    scopable: true,
    group_ids: [type.base_group_ids[0]]
  });
  const catalog = `outlet_${stamp}`;
  await make('/catalogs', { code: catalog, label: 'Outlet' });
  try {
    await page.goto(`/default/channels/catalogs/${catalog}`);
    const values = page.getByRole('region', { name: 'Values that differ in Outlet' });
    await values.getByRole('link', { name: `Set default for ${label}` }).click();

    const form = page.getByRole('main');
    await expect(form.getByRole('radio', { name: 'Catalogs' })).toBeChecked();
    await expect(form.getByRole('checkbox', { name: 'Outlet', exact: true })).toBeChecked();
    await form.getByLabel('Name', { exact: true }).fill('Outlet returns');
    await form.getByLabel('Code', { exact: true }).fill(code);
    await form.getByRole('combobox', { name: 'Entity type' }).click();
    await page.getByRole('option', { name: 'Product', exact: true }).click();
    await form.getByLabel('Default value').fill('30 days');
    await form.getByRole('button', { name: 'Activate' }).click();
    await expect(
      page.getByRole('row', { name: new RegExp(`Outlet returns.*${code}`) })
    ).toContainText('Outlet');
    await runJobs();

    const inside = await make('/entities', {
      entity_type_id: type.id,
      values: [],
      catalog_codes: [catalog]
    });
    const value = `/entities/${inside.id}/values/${attribute.id}/*/${catalog}/*`;
    expect(await get(value)).toMatchObject({
      value: '30 days',
      from: { source: `rule:${code}`, catalog }
    });

    await page.goto(`/default/channels/catalogs/${catalog}`);
    const row = values.getByRole('listitem').filter({ hasText: label });
    await expect(row).toContainText('1 with the default');
    await expect(row).toContainText('Default: 30 days');
    await row.getByRole('link', { name: 'Edit default: Outlet returns' }).click();
    await expect(page).toHaveURL(new RegExp(`/rules/${code}/edit$`));
    await expect(form.getByLabel('Default value')).toHaveValue('30 days');
    // Only defaults can be for catalogs
    await form.getByRole('radio', { name: 'Channels' }).check();
    await form.getByRole('combobox', { name: 'Action', exact: true }).click();
    await expect(page.getByRole('option')).not.toHaveCount(1);
    await page.keyboard.press('Escape');
  } finally {
    await deleteRules(page, code);
    await runJobs();
  }
});
