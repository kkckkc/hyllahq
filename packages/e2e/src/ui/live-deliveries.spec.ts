import { expect, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { createLiveDeliveryJob } from '../../../server/src/domain/liveDeliveries/liveDeliveryJob';
import { addCondition } from '../support/conditions';
import { e2eEnv } from '../support/env';
import {
  chooseForTarget,
  createTarget,
  editTarget,
  fileForm,
  openTargets
} from '../support/targets';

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
  await expect(page.getByText('No delivery targets yet')).toBeVisible();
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
  await expect(form.getByText('Every hour', { exact: true })).toBeVisible();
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
  await editTarget(page, 'Updates', dialog =>
    dialog.getByRole('radio', { name: /^Leave them/ }).check()
  );
  await expect(header).toContainText('Paused');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(header).toContainText('Next run: ');

  await chooseForTarget(page, name, /^Copy/);
  const copy = page.getByRole('form', { name: `Copy of ${name}` });
  await expect(copy.getByRole('combobox', { name: 'Language' })).not.toContainText('English');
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
  await editTarget(page, 'Updates', dialog =>
    dialog.getByRole('radio', { name: /^By hand/ }).check()
  );
  await expect(header).toContainText('By hand');
  await chooseForTarget(page, name, /^Delete/);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\?tab=targets$/);
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);

  // The same can be done from the list
  const row = page
    .getByRole('region', { name: 'Delivery targets' })
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: `${name} copy`, exact: true }) });
  const act = async (action: string) => {
    await row.getByRole('button', { name: `More for ${name} copy` }).click();
    await page.getByRole('menuitem', { name: new RegExp(`^${action}`) }).click();
  };
  await act('Pause');
  await expect(row).toContainText('Paused');
  await act('Resume');
  await expect(row).not.toContainText('Paused');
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

test('sends a target only changes, and everything again when asked', async ({ page }) => {
  const name = `Changes ${Date.now()}`;
  await page.goto('/');
  await createTarget(page, name, {
    updates: /^By hand/,
    destination: async form => {
      await form.getByRole('radio', { name: /^HTTP/ }).check();
      await form.getByRole('textbox', { name: 'URL' }).fill('https://receiver.invalid/feed');
      await form.locator('input[type=password]').fill('delivery-signing-secret');
      await form.getByRole('button', { name: 'Continue' }).click();
      const sends = form.getByRole('group', { name: 'What is sent' });
      // There is nothing to choose before it is known to follow live data
      await expect(sends).toHaveCount(0);
      await form.getByRole('radio', { name: /^By hand/ }).check();
      await sends.getByRole('radio', { name: /^Only changes/ }).check();
      await form.getByRole('button', { name: 'Back' }).click();
    },
    review: form => expect(form.getByText('Only changes', { exact: true })).toBeVisible()
  });
  await expect(page.getByRole('main').getByText('Only changes', { exact: true })).toBeVisible();
  await expect(fileForm(page).getByText('Price and stock updates')).toHaveCount(0);

  // What makes the receiver start over is told before it is saved
  await fileForm(page).getByRole('tab', { name: 'Manual' }).click();
  await expect(fileForm(page)).toContainText('sends everything again');
  await fileForm(page).getByRole('button', { name: 'Discard' }).click();
  await chooseForTarget(page, name, /^Send everything again/);
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Queued');

  const alsoFull = 'Also send everything at regular times';
  const main = page.getByRole('main');
  await editTarget(page, 'Updates', async dialog => {
    // Full deliveries go along with scheduled ones
    await expect(dialog.getByRole('checkbox', { name: alsoFull })).toHaveCount(0);
    await dialog.getByRole('radio', { name: /^Automatically/ }).check();
    await dialog.getByRole('checkbox', { name: alsoFull }).check();
    const full = dialog.getByRole('group', { name: 'Full deliveries' });
    await expect(full.getByRole('checkbox', { name: 'Sunday' })).toBeChecked();
    await expect(full.getByLabel('Time')).toHaveValue('03:00');
  });
  await expect(main.getByText('Next full delivery', { exact: true })).toBeVisible();
  await editTarget(page, 'Updates', dialog =>
    dialog.getByRole('checkbox', { name: alsoFull }).uncheck()
  );
  await expect(main.getByText('Next full delivery', { exact: true })).toHaveCount(0);

  await editTarget(page, 'Updates', dialog =>
    dialog
      .getByRole('group', { name: 'What is sent' })
      .getByRole('radio', { name: /^Everything/ })
      .check()
  );
  await expect(page.getByRole('main').getByText('Only changes', { exact: true })).toHaveCount(0);
  await chooseForTarget(page, name, /^Delete/);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\?tab=targets$/);
});

test('lists the assets of records, in the whole file or in a column', async ({ page }) => {
  const code = `assets_${Date.now()}`;
  await page.goto('/');
  await post(page, '/channels', { code, label: code, locale_codes: [] });
  const { id } = await post(page, `/channels/${code}/deliveries`, { name: code, method: 'file' });
  await page.goto(`/default/channels/${code}/targets/${id}`);
  const file = fileForm(page);
  const save = file.getByRole('button', { name: 'Save' });
  const choice = file.getByRole('tablist', { name: 'Assets' });
  await expect(choice.getByRole('tab', { name: 'Don’t include' })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await expect(file).not.toContainText('Images are listed without a URL');
  await choice.getByRole('tab', { name: 'Links' }).click();
  await expect(file).toContainText('Images are listed without a URL');
  await save.click();
  await expect(save).toHaveCount(0);
  await page.reload();
  await expect(choice.getByRole('tab', { name: 'Links' })).toHaveAttribute('aria-selected', 'true');

  // The columns of a manual layout decide for themselves
  await file.getByRole('tab', { name: 'Manual' }).click();
  await expect(choice).toHaveCount(0);
  const choose = async (label: string, option: string) => {
    await file.getByRole('combobox', { name: label }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  await choose('Channel field for id', 'Assets');
  await choose('Number of assets for id', 'Only the first');
  await choose('Part of the asset for id', 'Alt text');
  await save.click();
  await expect(save).toHaveCount(0);
  await page.reload();
  await expect(file.getByRole('combobox', { name: 'Channel field for id' })).toContainText(
    'Assets'
  );
  await expect(file.getByRole('combobox', { name: 'Asset role for id' })).toContainText(
    'All roles'
  );
  await expect(file.getByRole('combobox', { name: 'Number of assets for id' })).toContainText(
    'Only the first'
  );
  await expect(file.getByRole('combobox', { name: 'Part of the asset for id' })).toContainText(
    'Alt text'
  );
  await expect(await page.request.delete(`${base}/channels/${code}`)).toBeOK();
});

test('uploads the files of assets to a folder, where the method can', async ({ page }) => {
  const code = `uploads_${Date.now()}`;
  await page.goto('/');
  await post(page, '/channels', { code, label: code, locale_codes: [] });
  const { id } = await post(page, `/channels/${code}/deliveries`, {
    name: code,
    method: 's3',
    config: { bucket: 'shop', region: 'eu-north-1', access_key_id: 'key' },
    secret: 'secret'
  });
  await page.goto(`/default/channels/${code}/targets/${id}`);
  const file = fileForm(page);
  const save = file.getByRole('button', { name: 'Save' });
  const choice = file.getByRole('tablist', { name: 'Assets' });
  const folder = file.getByRole('textbox', { name: 'Folder for the files' });
  await expect(folder).toHaveCount(0);
  await choice.getByRole('tab', { name: 'Upload files' }).click();
  // No public links are needed
  await expect(file).not.toContainText('Images are listed without a URL');
  await expect(folder).toHaveValue('assets');
  await folder.fill('images/web');
  await save.click();
  await expect(save).toHaveCount(0);
  await page.reload();
  await expect(choice.getByRole('tab', { name: 'Upload files' })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await expect(folder).toHaveValue('images/web');
  await page.getByRole('button', { name: /^More for/ }).click();
  await expect(page.getByRole('menuitem', { name: /Upload all files again/ })).toBeVisible();
  await expect(await page.request.delete(`${base}/channels/${code}`)).toBeOK();
});

test('lets a column take one part of a link, and tells when images have no URL', async ({
  page
}) => {
  const code = `links_${Date.now()}`;
  await page.goto('/');
  await post(page, '/channels', { code, label: code, locale_codes: [] });
  const attribute = (suffix: string, type: string, config: unknown) =>
    post(page, '/attributes', {
      code: `${code}_${suffix}`,
      label: `${code} ${suffix}`,
      type,
      config
    });
  await attribute('photo', 'asset_reference', {});
  await attribute('part', 'entity_reference', { entity_types: ['product'], multiple: true });
  const { id } = await post(page, `/channels/${code}/deliveries`, {
    name: code,
    method: 'file',
    output_template: [{ name: 'link', source: { type: 'entity_id' } }]
  });
  await page.goto(`/default/channels/${code}/targets/${id}`);
  const file = fileForm(page);
  const choose = async (label: string, option: string) => {
    await file.getByRole('combobox', { name: label }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  const part = file.getByRole('combobox', { name: 'Part of the link for link' });
  await expect(part).toHaveCount(0);

  await choose('Channel field for link', `${code} part`);
  await choose('Part of the link for link', 'Primary identifier');
  await expect(file).not.toContainText('Only the ids of assets are sent');
  // Another field starts with the whole link again
  await choose('Channel field for link', `${code} photo`);
  await expect(part).toContainText('Whole link');
  await expect(file).toContainText('Only the ids of assets are sent');
  await choose('Part of the link for link', 'URL');
  await file.getByRole('button', { name: 'Save' }).click();
  await expect(file.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await page.reload();
  await expect(part).toContainText('URL');
  await expect(await page.request.delete(`${base}/channels/${code}`)).toBeOK();
});
