import { expect, test } from '@playwright/test';

// Creates its own record, so the seeded ones stay as they are
test('restores one old value and opens a version read-only', async ({ page }) => {
  const name = `E2E History ${Date.now()}`;
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Brand', { exact: true }).fill('Nordkap');
  await page.getByRole('button', { name: 'Create record' }).click();
  const brand = page.getByLabel('Brand', { exact: true });
  const title = page.getByLabel('Name', { exact: true });
  await expect(brand).toHaveValue('Nordkap');

  const save = page.getByRole('button', { name: 'Save', exact: true });
  await brand.fill('Sydkap');
  await save.click();
  await expect(save).toBeDisabled();
  await title.fill(`${name} edited`);
  await save.click();
  await expect(save).toBeDisabled();

  const sections = page.getByRole('navigation', { name: 'Record sections' });
  await sections.getByRole('link', { name: 'History' }).click();
  const rows = page.getByRole('list', { name: /^Versions/ }).getByRole('listitem');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Edited Name');
  await expect(rows.nth(1)).toContainText('Edited Brand');
  await expect(rows.nth(2)).toContainText('Created the record');

  // The first version is compared with the record as it is now
  await rows.nth(2).getByRole('button').click();
  const details = page.getByRole('region', { name: 'Version details' });
  await expect(details.getByRole('heading', { name: /compared with now$/ })).toBeVisible();
  await details.getByRole('button', { name: 'Restore old value: Brand' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('It returns to “Nordkap”');
  await confirm.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('Edited Brand');

  await sections.getByRole('link', { name: 'Content' }).click();
  await expect(brand).toHaveValue('Nordkap');
  await expect(title).toHaveValue(`${name} edited`);

  // The version before the restore, as it was, at an address of its own
  await sections.getByRole('link', { name: 'History' }).click();
  await rows.nth(1).getByRole('button').click();
  await details.getByRole('button', { name: /^Open v\d+ read-only$/ }).click();
  const version = page.getByRole('region', { name: /^Version \d+$/ });
  await expect(version.getByText('Sydkap')).toBeVisible();
  await page.reload();
  await expect(version.getByText('Sydkap')).toBeVisible();
  await version.getByRole('button', { name: 'Back to history' }).click();
  await expect(rows).toHaveCount(4);
  await page.goBack();
  await expect(version.getByText('Sydkap')).toBeVisible();
});
