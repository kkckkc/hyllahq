import { expect, test } from '@playwright/test';

test('shows the variant grid and inspects a variant', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: 'Merino Crew Sweater', exact: true }).click();
  await page.getByRole('link', { name: /^Variants/ }).click();

  // The tiles count the offered combinations, and filter the grid
  await expect(page.getByRole('button', { name: /offered combinations/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^\d+ exist$/ })).toBeVisible();
  await expect(page.getByText('Overrides', { exact: true })).toBeVisible();

  // Selecting a row shows what it holds in the inspector, and the link opens the record
  const inspector = page.getByRole('complementary', { name: 'Selected variant' });
  await page
    .getByRole('button', { name: /^Expand/ })
    .first()
    .click();
  await expect(inspector.getByText('Values on this level')).toBeVisible();
  await expect(inspector.getByRole('link', { name: /^Open / })).toBeVisible();

  // Collapsing everything leaves the levels below the model closed
  await page.getByRole('button', { name: 'Collapse all' }).click();
  await expect(page.getByRole('button', { name: /^Expand / }).first()).toBeVisible();
});
