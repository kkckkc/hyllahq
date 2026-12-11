import { expect, test } from '@playwright/test';

const base = '/api/workspaces/default';

// Gives the group of the brand a precedence for this test only, and takes it back afterwards
test('explains which source won, following the precedence of a group', async ({ page }) => {
  const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
    code: string;
    group_ids: string[];
  }[];
  const groupId = attributes.find(attribute => attribute.code === 'brand')?.group_ids[0];
  expect(groupId).toBeDefined();
  const groups = (await (await page.request.get(`${base}/attribute-groups`)).json()) as {
    id: string;
    code: string;
    sources: string[] | null;
  }[];
  const group = groups.find(candidate => candidate.id === groupId)!;
  const patch = (sources: string[] | null) =>
    page.request.patch(`${base}/attribute-groups/${group.id}`, { data: { sources } });

  expect((await patch(['ui', 'import:*'])).ok()).toBe(true);
  try {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('button', { name: 'New record' }).click();
    await page.getByLabel('Name', { exact: true }).fill(`E2E Precedence ${Date.now()}`);
    await page.getByLabel('Brand', { exact: true }).fill('Nordkap');
    await page.getByRole('button', { name: 'Create record' }).click();
    await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Nordkap');

    const brand = page
      .getByLabel('Brand', { exact: true })
      .locator('xpath=ancestor::*[.//button[@aria-label="Where this value came from"]][1]');
    await brand.getByRole('button', { name: 'Where this value came from' }).click();

    const details = page.getByRole('dialog', { name: 'Where this value came from' });
    await expect(details.getByText('Why this value')).toBeVisible();
    await expect(details.getByText(`Inherited from the group ${group.code}`)).toBeVisible();
    const table = details.getByRole('table', { name: /in the order they were weighed/ });
    await expect(table.getByRole('row', { name: /Hand edit.*Nordkap.*Shown/ })).toBeVisible();
  } finally {
    await patch(group.sources);
  }
});
