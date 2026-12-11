import { expect, test } from '@playwright/test';

const attributesPath = '/api/workspaces/default/attributes';

// Hands the brand over to imports for this test only, and gives it back afterwards
test('shows an attribute owned by an import as read-only', async ({ page }) => {
  const attributes = (await (await page.request.get(attributesPath)).json()) as {
    id: string;
    code: string;
    own_sources: string[] | null;
  }[];
  const brand = attributes.find(attribute => attribute.code === 'brand');
  expect(brand).toBeDefined();
  const patch = (sources: string[] | null) =>
    page.request.patch(`${attributesPath}/${brand!.id}`, { data: { sources } });

  expect((await patch(['import:*', 'ui'])).ok()).toBe(true);
  try {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();

    await expect(page.getByLabel('Brand', { exact: true })).toBeDisabled();
    await expect(page.getByText('Owned by import:*, so it is read-only here.')).toBeVisible();
    await expect(page.getByLabel('Name', { exact: true })).toBeEnabled();
  } finally {
    await patch(brand!.own_sources);
  }
});
