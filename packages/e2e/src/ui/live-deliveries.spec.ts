import { expect, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { createLiveDeliveryJob } from '../../../server/src/domain/liveDeliveries/liveDeliveryJob';
import { addCondition } from '../support/conditions';
import { e2eEnv } from '../support/env';
import { openTargets, saveTarget } from '../support/targets';

/** The page of a target looks for news every five seconds. */
const SLOW = { timeout: 20_000 };
const base = '/api/workspaces/default';

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [createLiveDeliveryJob(db), createDeliveryJob(db, loadServerConfig(e2eEnv))],
    id: 'live-e2e',
    name: 'Target test worker',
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

test('keeps a target up to date with what matches, and copies it for another language', async ({
  page
}) => {
  const stamp = Date.now();
  const outlet = `outlet_${stamp}`;
  const label = `Outlet ${stamp}`;
  const name = `Feed ${stamp}`;
  await page.goto('/');
  await post(page, '/channels', { code: outlet, label, locale_codes: ['en', 'sv-SE'] });

  await openTargets(page, outlet);
  await expect(page.getByText('This channel has no delivery targets.')).toBeVisible();
  await page.getByRole('button', { name: 'Add target' }).click();
  const form = page.getByRole('form', { name: 'New delivery target' });
  const next = form.getByRole('button', { name: 'Continue' });
  // A step is not left before it is complete
  await next.click();
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused();
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await next.click();
  await expect(form.getByRole('heading', { name: 'Updates' })).toBeFocused();
  await next.click();
  await expect(form.getByRole('heading', { name: 'Updates' })).toBeVisible();
  await form.getByRole('radio', { name: /^Automatically/ }).check();
  await form.getByRole('combobox', { name: 'How often' }).click();
  await page.getByRole('option', { name: 'At an interval' }).click();
  await form.getByRole('radio', { name: /^Matching products/ }).check();
  await form.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  const text = await addCondition(form, 'Contains text (at least 3 characters)');
  await expect(next).toBeDisabled();
  await text.getByRole('textbox').fill('Backpack');
  const count = /^1 of the \d+ products of the channel match$/;
  await expect(form.getByText(count)).toBeVisible();
  await next.click();
  await expect(form.getByText('Every hour')).toBeVisible();
  await expect(form.getByText(/matching “Backpack”/)).toBeVisible();
  // What was entered is still there on the way back
  await form.getByRole('button', { name: 'Back' }).click();
  await expect(text.getByRole('textbox')).toHaveValue('Backpack');
  await next.click();
  await form.getByRole('button', { name: 'Create target' }).click();

  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  const header = page.getByRole('main').locator('header');
  await expect(header).toContainText(/Every hour · .*Next run: .* · Never delivered/);
  await page.getByRole('button', { name: 'Deliver now' }).click();
  const history = page.getByRole('region', { name: 'History' });
  const sent = history.getByRole('row').filter({ hasText: 'Succeeded' });
  await expect
    .poll(async () => {
      await runJobs();
      return sent.count();
    }, SLOW)
    .toBe(1);
  await expect(sent.getByRole('button', { name: 'Download' })).toBeVisible();

  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(header).toContainText('Paused');
  // Saving something else does not start it
  const settings = page.getByRole('form', { name: 'Settings' });
  await settings.getByRole('radio', { name: /^Leave them/ }).check();
  await saveTarget(page);
  await expect(header).toContainText('Paused');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(header).toContainText('Next run: ');

  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  const copy = page.getByRole('form', { name: `Copy of ${name}` });
  await expect(copy.getByRole('combobox', { name: 'Languages' })).not.toContainText('English');
  await copy.getByRole('textbox', { name: 'Name', exact: true }).fill(`${name} copy`);
  await copy.getByRole('button', { name: 'Continue' }).click();
  await expect(copy.getByRole('radio', { name: /^Automatically/ })).toBeChecked();
  await expect(copy.getByRole('radio', { name: /^Leave them/ })).toBeChecked();
  await copy.getByRole('button', { name: 'Continue' }).click();
  await copy.getByRole('button', { name: 'Create target' }).click();
  await expect(page.getByRole('heading', { level: 1, name: `${name} copy` })).toBeVisible();

  // Both are in the overview of all channels
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Data in & out' })
    .click();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Deliveries' })
    .click();
  await expect(page).toHaveURL(/\/default\/deliveries$/);
  await expect(page.getByRole('row').filter({ hasText: label })).toHaveCount(2);

  // A product that does not match is told so
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  const links = page.getByRole('main').getByRole('table').getByRole('link');
  await links.filter({ hasNotText: 'Backpack' }).first().click();
  await page.getByRole('link', { name: /^Readiness/ }).click();
  await page.getByRole('button', { name: new RegExp(label) }).click();
  const leftOut = page.getByRole('region', { name: 'Not sent to these targets' });
  await expect(leftOut.getByRole('link')).toHaveCount(2);
  await leftOut.getByRole('link', { name, exact: true }).click();

  // Kept up to date no more
  await settings.getByRole('radio', { name: /^By hand/ }).check();
  await saveTarget(page);
  await expect(header).toContainText('By hand');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\?tab=targets$/);
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);

  // The same can be done from the list
  const row = page
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: `${name} copy`, exact: true }) });
  const act = async (action: string) => {
    await row.getByRole('button', { name: `More for ${name} copy` }).click();
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  await act('Pause');
  await expect(row).toContainText('Paused');
  await act('Resume');
  await expect(row).toContainText('Next run: ');
  await act('Deliver now');
  await expect(row).toContainText('Queued');
  await row.getByRole('button', { name: `More for ${name} copy` }).click();
  await expect(page.getByRole('menuitem', { name: 'Deliver now' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Deliver release' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => {
      await runJobs();
      return row.textContent();
    }, SLOW)
    .toContain('Succeeded');
  await act('Copy');
  await expect(page.getByRole('form', { name: `Copy of ${name} copy` })).toBeVisible();
  await page.goBack();
  await act('Delete');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(row).toHaveCount(0);
  await expect(await page.request.delete(`${base}/channels/${outlet}`)).toBeOK();
});
