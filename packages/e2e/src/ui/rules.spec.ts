import { expect, test } from '@playwright/test';

const base = '/api/workspaces/default';

// Without transitions, so that the long attribute list is not clicked while it is still opening
test.use({ contextOptions: { reducedMotion: 'reduce' } });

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
    const rules = (await (await page.request.get(`${base}/rules`)).json()) as {
      id: string;
      code: string;
    }[];
    for (const rule of rules.filter(candidate => candidate.code === code)) {
      await page.request.delete(`${base}/rules/${rule.id}`);
    }
  }
});
