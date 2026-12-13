import { expect, type Page, test } from '@playwright/test';

const createProduct = async (page: Page, name: string, brand: string) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Brand', { exact: true }).fill(brand);
  await page.getByRole('button', { name: 'Create record' }).click();
  // The form of a new record has the same fields, so wait for the record's own address
  await expect(page).not.toHaveURL(/\/new/);
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue(brand);
  return page.url();
};

// Creates its own records, so the seeded ones stay as they are
test('merges a duplicate product and leads its address to the survivor', async ({ page }) => {
  const stamp = Date.now();
  const survivor = `E2E Kept ${stamp}`;
  const duplicate = `E2E Duplicate ${stamp}`;
  await createProduct(page, survivor, 'Nordkap');
  const oldAddress = await createProduct(page, duplicate, 'Solvik');

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Merge into…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Merge records' });
  await dialog.getByLabel('Find the other record').fill(survivor);
  await dialog.getByRole('button', { name: new RegExp(survivor) }).click();
  await dialog
    .getByRole('radiogroup', { name: 'Brand' })
    .getByRole('radio', { name: /Solvik/ })
    .click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: '/private/tmp/claude-501/s/981400489648/scratchpad/dialog.png' });
  await dialog.getByRole('button', { name: 'Merge records' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Solvik');

  await page.goto(oldAddress);
  await expect(
    page.getByRole('heading', { name: 'This record isn’t here any more' })
  ).toBeVisible();
  await expect(page.getByText(`${duplicate} was merged into ${survivor}`)).toBeVisible();
  await page.screenshot({
    path: '/private/tmp/claude-501/s/981400489648/scratchpad/tombstone.png'
  });
  await page.getByRole('button', { name: `Go to ${survivor}` }).click();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Solvik');
});
