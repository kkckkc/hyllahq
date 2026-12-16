import { expect, test } from '@playwright/test';

test('archives a record, restores it and deletes it for good', async ({ page }) => {
  const base = '/api/workspaces/default';
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await expect(page).toHaveURL(/\/catalog\/[^/]+$/);
  const catalogUrl = page.url();
  const entityTypeId = new URL(catalogUrl).pathname.split('/').at(-1)!;
  const attributes = (await (await page.request.get(`${base}/attributes`)).json()) as {
    code: string;
    id: string;
  }[];
  const name = attributes.find(attribute => attribute.code === 'name')!;
  const title = `Archive fixture ${Date.now()}`;
  const created = await page.request.post(`${base}/entities`, {
    data: {
      entity_type_id: entityTypeId,
      values: [{ attribute_id: name.id, locale: 'en', channel: '*', value: title }]
    }
  });
  expect(created.ok()).toBe(true);
  const { id } = (await created.json()) as { id: string };

  const archive = async () => {
    await page.goto(`${catalogUrl}/${id}`);
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitemradio', { name: /^Archived/ }).click();
    const dialog = page.getByRole('dialog', { name: `Archive ${title}?` });
    await expect(dialog.getByText('What happens in each channel')).toBeVisible();
    await page.screenshot({ path: '/private/tmp/claude-501/s/045199661117/scratchpad/dialog.png' });
    await dialog.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  };
  const row = page.getByRole('row').filter({ hasText: title });

  await archive();
  await page.goto(`${catalogUrl}/archived`);
  await expect(row).toContainText('Discontinued');
  await page.screenshot({ path: '/private/tmp/claude-501/s/045199661117/scratchpad/list.png' });
  await row.getByRole('button', { name: 'Restore' }).click();
  await expect(row).toHaveCount(0);

  await archive();
  await page.goto(`${catalogUrl}/archived`);
  await row.getByRole('button', { name: 'Delete…' }).click();
  const confirm = page.getByRole('dialog', { name: `Delete ${title} permanently?` });
  const submit = confirm.getByRole('button', { name: 'Delete permanently' });
  await expect(submit).toBeDisabled();
  await confirm.getByRole('textbox').fill(title);
  await submit.click();
  await expect(row).toHaveCount(0);
  expect((await page.request.get(`${base}/entities/${id}`)).status()).toBe(404);
});
