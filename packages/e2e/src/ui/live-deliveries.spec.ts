import { expect, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { createLiveDeliveryJob } from '../../../server/src/domain/liveDeliveries/liveDeliveryJob';
import { addCondition } from '../support/conditions';
import { e2eEnv } from '../support/env';

/** The page of a live delivery looks for news every five seconds. */
const SLOW = { timeout: 20_000 };
const base = '/api/workspaces/default';

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [createLiveDeliveryJob(db), createDeliveryJob(db, loadServerConfig(e2eEnv))],
    id: 'live-e2e',
    name: 'Live delivery test worker',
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

const post = async (page: Page, path: string, data: unknown) => {
  const response = await page.request.post(`${base}${path}`, { data });
  await expect(response).toBeOK();
  return (await response.json()) as { id: string };
};

test('keeps targets of two channels up to date', async ({ page }) => {
  const stamp = Date.now();
  const outlet = `outlet_${stamp}`;
  const name = `Outerwear to feeds ${stamp}`;
  await post(page, '/channels', { code: outlet, label: `Outlet ${stamp}`, locale_codes: ['en'] });
  const file = { method: 'file', locale: 'en', follows: 'live' };
  await post(page, '/channels/web/deliveries', {
    ...file,
    name: `Strict ${stamp}`,
    validation_rules: [{ field: 'missing_target_title', required: true }]
  });
  await post(page, `/channels/${outlet}/deliveries`, { ...file, name: `Feed ${stamp}` });
  await post(page, `/channels/${outlet}/deliveries`, {
    ...file,
    name: `Shop ${stamp}`,
    follows: 'releases'
  });

  await page.goto('/default/live-deliveries');
  await page.getByRole('button', { name: 'New live delivery' }).click();
  const editor = page.getByRole('dialog', { name: 'New live delivery' });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await editor.getByRole('button', { name: 'Create' }).click();
  await expect(editor.getByText('Choose at least one target.')).toBeVisible();

  const strict = editor.getByRole('checkbox', { name: new RegExp(`^Strict ${stamp}`) });
  await strict.check();
  await editor.getByRole('checkbox', { name: new RegExp(`^Feed ${stamp}`) }).check();
  await expect(
    editor.getByRole('checkbox', { name: new RegExp(`^Shop ${stamp}.*follows releases`) })
  ).toBeDisabled();
  await editor.getByRole('radio', { name: /^Matching products/ }).check();
  await editor.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  const text = await addCondition(editor, 'Contains text (at least 3 characters)');
  await text.getByRole('textbox').fill('Backpack');
  await expect(editor.getByText('1 product matches', { exact: true })).toHaveCount(2);
  await editor.getByRole('combobox', { name: 'How often' }).click();
  await page.getByRole('option', { name: 'At an interval' }).click();
  await editor.getByRole('button', { name: 'Create' }).click();

  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText(/Every hour · Next run: /)).toBeVisible();
  await expect(page.getByText(/matching “Backpack”/)).toBeVisible();
  await expect(page.getByText('It has not run yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Run now' }).click();
  await expect
    .poll(async () => {
      await runJobs();
      return page.getByText(/· Sent to some targets/).count();
    }, SLOW)
    .toBe(1);
  await expect(page.getByRole('row').filter({ hasText: `Feed ${stamp}` })).toContainText(
    'Succeeded'
  );
  const failed = page.getByRole('row').filter({ hasText: `Strict ${stamp}` });
  await expect(failed).toContainText('No records passed delivery validation');
  await failed.getByRole('button', { name: /Rejected records \([1-9]/ }).click();
  await expect(page.getByRole('heading', { name: 'Rejection report' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByText('Every hour · Paused')).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const edited = page.getByRole('dialog', { name: `Edit ${name}` });
  await expect(
    edited.getByRole('checkbox', { name: new RegExp(`^Strict ${stamp}`) })
  ).toBeChecked();
  await edited.getByRole('checkbox', { name: new RegExp(`^Strict ${stamp}`) }).uncheck();
  await edited.getByRole('radio', { name: /^Leave them/ }).check();
  await edited.getByRole('button', { name: 'Save' }).click();
  await expect(edited).toBeHidden();
  await expect(page.getByText(/^Left on the targets/)).toBeVisible();

  await page.goto(`/default/channels/${outlet}`);
  const section = page.getByRole('region', { name: 'Live deliveries' });
  await section.getByRole('link', { name }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/default\/live-deliveries$/);
  await expect(page.getByRole('link', { name })).toHaveCount(0);
});
