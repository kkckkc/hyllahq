import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createTransferJobs } from '../../../server/src/domain/transfers/transferJobs';
import { addCondition } from '../support/conditions';
import { e2eEnv } from '../support/env';

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: createTransferJobs(db),
    id: 'export-e2e',
    name: 'Export test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    await server.poll();
    await server.idle();
  } finally {
    await db.core.close();
  }
};

test('exports what matches a filter, or a saved view', async ({ page }) => {
  const base = '/api/workspaces/default';
  const types = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    label: string;
  }[];
  const product = types.find(type => type.label === 'Product')!;
  const name = `Backpacks ${Date.now()}`;
  const view = await page.request.post(`${base}/saved-views`, {
    data: {
      name,
      entity_type_id: product.id,
      record_filter: { match: 'all', conditions: [{ field: 'text', text: 'Backpack' }] }
    }
  });
  await expect(view).toBeOK();

  await page.goto('/default/jobs');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const dialog = page.getByRole('dialog', { name: 'Export CSV' });
  const start = dialog.getByRole('button', { name: 'Start export' });
  await dialog.getByLabel('Records', { exact: true }).selectOption('Matching a filter');
  await dialog.getByLabel('Record type').selectOption('Product');
  await expect(dialog.getByText(/records match now/)).toBeVisible();
  const text = await addCondition(dialog, 'Contains text (at least 3 characters)');
  // Leaving out what is unfinished would export more than was meant
  await expect(start).toBeDisabled();
  await text.getByRole('textbox').fill('Trail Backpack 30L');
  await expect(dialog.getByText(/1 record matches now/)).toBeVisible();
  await expect(start).toBeEnabled();

  await dialog.getByLabel('Records', { exact: true }).selectOption(`Saved view: ${name}`);
  await expect(dialog.getByText(/matching “Backpack”/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Edit a copy of the criteria' }).click();
  await expect(dialog.getByText(/Changes to the view no longer count/)).toBeVisible();
  await dialog.getByRole('textbox', { name: /Contains text/ }).fill('Trail Backpack 30L');
  await expect(dialog.getByText(/1 record matches now/)).toBeVisible();
  const started = page.waitForResponse(
    response => response.url().endsWith('/transfers/exports') && response.ok()
  );
  await start.click();
  const { id } = (await (await started).json()) as { id: string };
  await expect(dialog).toBeHidden();
  await runJobs();
  const file = await page.request.get(`${base}/transfers/runs/${id}/file`);
  await expect(file).toBeOK();
  const csv = await file.text();
  expect(csv).toContain('Trail Backpack 30L');
  expect(csv).not.toContain('Socks');
});
