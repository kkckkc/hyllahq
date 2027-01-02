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

  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Import & export' })
    .click();
  await page.getByRole('tab', { name: 'Export' }).click();
  const form = page.getByRole('form', { name: 'Export CSV' });
  const start = form.getByRole('button', { name: 'Start export' });
  const records = form.getByRole('combobox', { name: 'Records', exact: true });
  await records.click();
  await page.getByRole('option', { name: 'Matching a filter' }).click();
  await form.getByRole('combobox', { name: 'Record type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await expect(form.getByText(/records match now/)).toBeVisible();
  const text = await addCondition(form, 'Contains text (at least 3 characters)');
  // Leaving out what is unfinished would export more than was meant
  await expect(start).toBeDisabled();
  await text.getByRole('textbox').fill('Trail Backpack 30L');
  await expect(form.getByText(/1 record matches now/)).toBeVisible();
  await expect(start).toBeEnabled();

  await records.click();
  await page.getByRole('option', { name: `Saved view: ${name}` }).click();
  await expect(form.getByText(/matching “Backpack”/)).toBeVisible();
  await form.getByRole('button', { name: 'Edit a copy of the criteria' }).click();
  await expect(form.getByText(/Changes to the view no longer count/)).toBeVisible();
  await form.getByRole('textbox', { name: /Contains text/ }).fill('Trail Backpack 30L');
  await expect(form.getByText(/1 record matches now/)).toBeVisible();
  const started = page.waitForResponse(
    response => response.url().endsWith('/transfers/exports') && response.ok()
  );
  await start.click();
  const { id } = (await (await started).json()) as { id: string };
  // It is followed in the history
  await expect(page).toHaveURL(new RegExp(`/import-export\\?tab=history&run=${id}`));
  await expect(page.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
  await runJobs();
  const file = await page.request.get(`${base}/transfers/runs/${id}/file`);
  await expect(file).toBeOK();
  const csv = await file.text();
  expect(csv).toContain('Trail Backpack 30L');
  expect(csv).not.toContain('Socks');
});

test('exports what a record list shows', async ({ page }) => {
  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Product' })).toBeVisible();
  await page.goto(`${page.url()}?q=Trail%20Backpack%2030L`);
  await page.getByRole('button', { name: 'More actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Export CSV' }).click();
  const form = page.getByRole('form', { name: 'Export CSV' });
  await expect(form.getByRole('combobox', { name: 'Records', exact: true })).toHaveText(
    'Matching a filter'
  );
  await expect(form.getByText(/1 record matches now/)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/catalog\//);
});
