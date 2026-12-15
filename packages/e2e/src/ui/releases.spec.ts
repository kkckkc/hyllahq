import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { createReleaseJob } from '../../../server/src/domain/releases/releaseJob';
import { e2eEnv } from '../support/env';

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [createReleaseJob(db), createDeliveryJob(db, loadServerConfig(e2eEnv))],
    id: 'release-e2e',
    name: 'Release test worker',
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

test('creates a release from the catalog and downloads it through a delivery target', async ({
  page
}) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await creation.getByRole('textbox', { name: 'Name' }).fill('Trail release');
  await creation.getByRole('combobox', { name: 'Channel' }).selectOption('web');
  await creation.getByRole('combobox', { name: 'Locale' }).selectOption('en');
  await creation.getByRole('button', { name: 'Create release' }).click();

  const history = page.getByRole('dialog', { name: 'Releases for Web shop' });
  const release = history.getByRole('row').filter({ hasText: 'Trail release' });
  await expect(release.getByText('Queued', { exact: true })).toBeVisible();
  await runJobs();
  await expect(release.getByText('Ready', { exact: true })).toBeVisible();

  const target = await page.request.post('/api/workspaces/default/channels/web/deliveries', {
    data: { name: 'Web file', method: 'file', locale: 'en' }
  });
  expect(target.ok()).toBe(true);
  await page.goto('/default/channels');
  await page
    .getByRole('row')
    .filter({ hasText: 'Web shop' })
    .getByRole('button', { name: 'Deliveries' })
    .click();
  const targetRow = page.getByRole('row').filter({ hasText: 'Web file' });
  await targetRow.getByRole('button', { name: 'Deliver release' }).click();
  const send = page.getByRole('dialog', { name: 'Deliver release' });
  await send.getByRole('combobox', { name: 'Releases' }).selectOption({
    value: (await send.getByRole('option', { name: /^Trail release/ }).getAttribute('value'))!
  });
  await send.getByRole('button', { name: 'Deliver release' }).click();
  await expect(send).toBeHidden();
  await runJobs();

  await targetRow.getByRole('button', { name: 'History' }).click();
  const sent = page
    .getByRole('dialog', { name: 'Web file' })
    .getByRole('row')
    .filter({ hasText: 'Trail release' });
  const download = page.waitForEvent('download');
  await sent.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
});

test('configures a target rule and opens its rejection report', async ({ page }) => {
  await page.goto('/default/channels');
  await page
    .getByRole('row')
    .filter({ hasText: 'Web shop' })
    .getByRole('button', { name: 'Deliveries' })
    .click();
  await page.getByRole('button', { name: 'New delivery target' }).click();
  const editor = page.getByRole('dialog', { name: 'New delivery target' });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Validated file');
  await editor.getByRole('button', { name: 'Add validation rule' }).click();
  await editor.getByRole('textbox', { name: 'Exported field' }).fill('missing_target_title');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();

  const target = page.getByRole('row').filter({ hasText: 'Validated file' });
  await target.getByRole('button', { name: 'Deliver now' }).click();
  await runJobs();
  await target.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('dialog', { name: 'Validated file' });
  await history.getByRole('button', { name: /Rejected records \([1-9]/ }).click();
  await expect(history.getByRole('heading', { name: 'Rejection report' })).toBeVisible();
  await expect(
    history.getByRole('row').filter({ hasText: 'missing_target_title' }).first()
  ).toContainText('A required value is missing');
});
