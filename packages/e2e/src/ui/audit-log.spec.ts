import { expect, test } from '@playwright/test';

test('shows security events and downloads the log', async ({ page }) => {
  // A security event of the workspace to look at
  const created = await page.request.post('/api/auth/tokens', {
    data: { workspace: 'default', name: 'Audit spec', capabilities: ['workspace.view'] }
  });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();

  await page.goto('/default/settings/audit-log?kind=security');
  const events = page.getByRole('region', { name: 'Events' });
  await expect(events.getByRole('button', { name: /Created API token for/ }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Export' });
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/^audit-log-.*\.csv$/);

  // Put back for the other tests
  await page.request.delete(`/api/auth/tokens/${id}`);
});
