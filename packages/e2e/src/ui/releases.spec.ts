import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { createRecurringJob } from '../../../server/src/domain/recurring/recurringJob';
import { createPublicationJob } from '../../../server/src/domain/releases/publicationJob';
import { createReleaseJob } from '../../../server/src/domain/releases/releaseJob';
import { addCondition } from '../support/conditions';
import { e2eEnv } from '../support/env';

/** The list of what is repeated looks for news every five seconds. */
const SLOW = { timeout: 20_000 };

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [
      createReleaseJob(db),
      createRecurringJob(db),
      createPublicationJob(db),
      createDeliveryJob(db, loadServerConfig(e2eEnv))
    ],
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
  const target = await page.request.post('/api/workspaces/default/channels/web/deliveries', {
    data: { name: 'Web file', method: 'file', locale: 'en', follows: 'releases' }
  });
  expect(target.ok()).toBe(true);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Release' }).click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await creation.getByRole('textbox', { name: 'Name' }).fill('Trail release');
  await creation.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: 'Web shop', exact: true }).click();
  await creation.getByRole('combobox', { name: 'Locale' }).click();
  await page.getByRole('option', { name: /^(English|en)$/ }).click();
  await creation.getByRole('checkbox', { name: 'Web file' }).check();
  await creation.getByRole('button', { name: 'Create', exact: true }).click();

  const history = page.getByRole('dialog', { name: 'Releases for Web shop' });
  await expect(history.getByText('Checking products', { exact: true })).toBeVisible();
  await runJobs();
  await expect(history.getByText('Ready to confirm', { exact: true })).toBeVisible();
  await history.getByRole('button', { name: 'Confirm publication' }).click();
  await expect
    .poll(async () => {
      await runJobs();
      return history.getByRole('button', { name: 'Download' }).count();
    })
    .toBe(1);
  const download = page.waitForEvent('download');
  await history.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.json$/);
});

test('creates a release from the search of the list and shows its criteria afterwards', async ({
  page
}) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('tab', { name: /^Active/ }).click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'More actions' }).first().click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await expect(
    creation.getByRole('radio', { name: /Release records matching this search/ })
  ).toBeChecked();
  await expect(creation.getByRole('radio', { name: /Only the 1 selected record/ })).toBeVisible();
  await creation.getByRole('textbox', { name: 'Name' }).fill('Active release');
  await creation.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: 'Web shop', exact: true }).click();
  await creation.getByRole('radio', { name: /Snapshot only/ }).check();
  await expect(creation.getByText(/status Active/)).toBeVisible();
  await expect(creation.getByText(/records? match(es)? now/)).toBeVisible();
  await creation.getByRole('button', { name: 'Create', exact: true }).click();

  const releases = page.getByRole('dialog', { name: 'Releases for Web shop' });
  const criteria = releases.getByRole('region', { name: 'Search criteria' });
  await expect(criteria.getByText(/status Active/)).toBeVisible();
  await runJobs();
  await expect(criteria.getByText(/products? matched/)).toBeVisible();
  await expect(criteria.getByText('The records are settled.', { exact: false })).toBeVisible();
  await releases.getByRole('button', { name: 'Releases', exact: true }).click();
  await releases.getByRole('button', { name: 'Active release' }).click();
  await expect(criteria).toBeVisible();
});

test('edits a copy of the criteria of a saved view, also of a release and its schedule', async ({
  page
}) => {
  const base = '/api/workspaces/default';
  const types = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    label: string;
  }[];
  const viewName = `Active ones ${Date.now()}`;
  const view = await page.request.post(`${base}/saved-views`, {
    data: {
      name: viewName,
      visibility: 'workspace',
      entity_type_id: types.find(type => type.label === 'Product')!.id,
      record_filter: {
        match: 'all',
        conditions: [{ field: 'status', op: 'any_of', values: ['active'] }]
      }
    }
  });
  await expect(view).toBeOK();
  const target = await page.request.post(`${base}/channels/web/deliveries`, {
    data: { name: 'Edited file', method: 'file', locale: 'en', follows: 'releases' }
  });
  await expect(target).toBeOK();

  const create = async (name: string) => {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('tab', { name: /^Active/ }).click();
    await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
    await page.getByRole('button', { name: 'More actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Create release' }).click();
    const creation = page.getByRole('dialog', { name: 'Create release' });
    await creation.getByRole('textbox', { name: 'Name' }).fill(name);
    await creation.getByRole('combobox', { name: 'Channel' }).click();
    await page.getByRole('option', { name: 'Web shop', exact: true }).click();
    await creation.getByRole('combobox', { name: 'Locale' }).click();
    await page.getByRole('option', { name: /^(English|en)$/ }).click();
    await creation.getByRole('combobox', { name: 'Criteria from' }).click();
    await page.getByRole('option', { name: `Saved view: ${viewName}` }).click();
    await expect(creation.getByText(/The release follows the view/)).toBeVisible();
    return creation;
  };
  const releases = page.getByRole('dialog', { name: 'Releases for Web shop' });
  const criteria = releases.getByRole('region', { name: 'Search criteria' });

  const creation = await create('Copied criteria');
  await creation.getByRole('button', { name: 'Edit a copy of the criteria' }).click();
  await expect(creation.getByText(/The release follows the view/)).toBeHidden();
  const text = await addCondition(creation, 'Contains text (at least 3 characters)');
  await creation.getByRole('checkbox', { name: 'Edited file' }).check();
  const submit = creation.getByRole('button', { name: 'Create', exact: true });
  await expect(submit).toBeDisabled();
  await text.getByRole('textbox').fill('nothing is called this');
  await expect(creation.getByText('0 records match now')).toBeVisible();
  await submit.click();

  await expect(criteria.getByText(/matching “nothing is called this”/)).toBeVisible();
  await expect
    .poll(async () => {
      await runJobs();
      return releases.getByText('No records match the criteria.').count();
    }, SLOW)
    .toBeGreaterThan(0);
  await criteria.getByRole('button', { name: 'Edit criteria' }).click();
  await criteria.getByRole('button', { name: /^Remove condition 2/ }).click();
  await expect(criteria.getByText(/[1-9]\d* records? match(es)? now/)).toBeVisible();
  await releases.getByRole('button', { name: 'Check again' }).click();
  await expect(criteria.getByRole('button', { name: 'Undo changes' })).toBeHidden();
  const confirm = releases.getByRole('button', { name: 'Confirm publication' });
  await expect
    .poll(async () => {
      await runJobs();
      return confirm.count();
    }, SLOW)
    .toBe(1);
  await expect(confirm).toBeEnabled();
  await criteria.getByRole('button', { name: 'Edit criteria' }).click();
  await expect(confirm).toBeDisabled();
  await criteria.getByRole('button', { name: 'Undo changes' }).click();
  await expect(confirm).toBeEnabled();

  const repeated = await create('Repeated view');
  await repeated.getByRole('switch', { name: 'Repeat on a schedule' }).click();
  await repeated.getByRole('checkbox', { name: 'Edited file' }).check();
  await repeated.getByRole('button', { name: 'Save schedule' }).click();
  const item = releases.getByRole('region', { name: 'Repeated view' });
  await expect(item.getByText(new RegExp(viewName))).toBeVisible();
  await item.getByRole('button', { name: 'Edit' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Repeated view' });
  await editor.getByRole('button', { name: 'Edit a copy of the criteria' }).click();
  const more = await addCondition(editor, 'Contains text (at least 3 characters)');
  await more.getByRole('textbox').fill('Backpack');
  await expect(editor.getByText(/[1-9]\d* records? match(es)? now/)).toBeVisible();
  await editor.getByRole('button', { name: 'Save schedule' }).click();
  await expect(editor).toBeHidden();
  await expect(item.getByText(/matching “Backpack”/)).toBeVisible();
  await expect(item.getByText(new RegExp(viewName))).toBeHidden();
  await item.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(item).toBeHidden();
});

test('repeats a release on a schedule, and shows how its runs ended', async ({ page }) => {
  await page.goto('/');
  const target = await page.request.post('/api/workspaces/default/channels/web/deliveries', {
    data: { name: 'Nightly file', method: 'file', locale: 'en', follows: 'releases' }
  });
  expect(target.ok()).toBe(true);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Release' }).click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await creation.getByRole('textbox', { name: 'Name' }).fill('Nightly range');
  await creation.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: 'Web shop', exact: true }).click();
  await creation.getByRole('combobox', { name: 'Locale' }).click();
  await page.getByRole('option', { name: /^(English|en)$/ }).click();
  await creation.getByRole('switch', { name: 'Repeat on a schedule' }).click();
  await creation.getByRole('combobox', { name: 'How often' }).click();
  await page.getByRole('option', { name: 'On chosen days' }).click();
  for (const day of ['Tuesday', 'Wednesday', 'Thursday']) {
    await creation.getByRole('checkbox', { name: day }).uncheck();
  }
  await creation.getByLabel('Time', { exact: true }).fill('00:30');
  await creation.getByRole('checkbox', { name: 'Nightly file' }).check();
  await creation.getByRole('button', { name: 'Save schedule' }).click();

  const releases = page.getByRole('dialog', { name: 'Releases for Web shop' });
  const item = releases.getByRole('region', { name: 'Nightly range' });
  await expect(item.getByText('Monday, Friday at 00:30')).toBeVisible();
  await expect(item.getByText(/^Next run: /)).toBeVisible();
  await item.getByRole('button', { name: 'Run now' }).click();
  await expect
    .poll(async () => {
      await runJobs();
      return item.getByText(/· Published/).count();
    }, SLOW)
    .toBe(1);
  await item.getByRole('button', { name: 'Run now' }).click();
  await expect
    .poll(async () => {
      await runJobs();
      return item.getByText(/Skipped: Nothing changed since the previous run/).count();
    }, SLOW)
    .toBe(1);
  await item.getByRole('button', { name: 'Runs', exact: true }).click();
  await expect(item.getByRole('table', { name: 'Runs of Nightly range' })).toBeVisible();

  await item.getByRole('button', { name: 'Edit' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit Nightly range' });
  await expect(editor.getByLabel('Time', { exact: true })).toHaveValue('00:30');
  await expect(editor.getByRole('checkbox', { name: 'Monday' })).toBeChecked();
  await expect(editor.getByRole('checkbox', { name: 'Tuesday' })).not.toBeChecked();
  await editor.getByRole('combobox', { name: 'How often' }).click();
  await page.getByRole('option', { name: 'Every day' }).click();
  await editor.getByRole('button', { name: 'Save schedule' }).click();
  await expect(editor).toBeHidden();
  await expect(item.getByText('Every day at 00:30')).toBeVisible();
  await item.getByRole('button', { name: 'Pause' }).click();
  await expect(item.getByText('Paused', { exact: true })).toBeVisible();

  await item.getByRole('button', { name: 'Open release' }).first().click();
  await expect(releases.getByText('Nightly range').first()).toBeVisible();
  await releases.getByRole('button', { name: 'Recurring releases' }).click();
  await item.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(item).toBeHidden();
});

test('configures a target rule and opens its rejection report', async ({ page }) => {
  await page.goto('/default/channels/web');
  await page.getByRole('button', { name: 'Deliveries' }).click();
  await page.getByRole('button', { name: 'New delivery target' }).click();
  const editor = page.getByRole('dialog', { name: 'New delivery target' });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Validated file');
  await editor.getByRole('radio', { name: /^Live data/ }).check();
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

test('saves the file layout of a delivery target', async ({ page }) => {
  await page.goto('/default/channels/web');
  await page.getByRole('button', { name: 'Deliveries' }).click();
  await page.getByRole('button', { name: 'New delivery target' }).click();
  const editor = page.getByRole('dialog', { name: 'New delivery target' });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Own layout');
  await editor.getByRole('radio', { name: /^Live data/ }).check();
  await editor.getByRole('checkbox', { name: 'Choose columns and fields' }).check();
  await editor.getByRole('textbox', { name: 'Column or field name' }).fill('sku');
  await editor.getByRole('button', { name: 'Add all fields' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();

  await page
    .getByRole('row')
    .filter({ hasText: 'Own layout' })
    .getByRole('button', { name: 'Edit' })
    .click();
  const saved = page.getByRole('dialog', { name: 'Own layout' });
  await expect(saved.getByRole('textbox', { name: 'Column or field name' }).first()).toHaveValue(
    'sku'
  );
  expect(
    await saved.getByRole('textbox', { name: 'Column or field name' }).count()
  ).toBeGreaterThan(1);
});

test('previews an unpublish, records a reason and downloads the rollback', async ({ page }) => {
  const base = '/api/workspaces/default';
  const channel = `${base}/channels/web`;
  await page.goto('/default/channels/web');
  const targetResponse = await page.request.post(`${channel}/deliveries`, {
    data: {
      name: 'Rollback file',
      method: 'file',
      locale: 'en',
      follows: 'releases',
      rollback: 'empty'
    }
  });
  expect(targetResponse.ok()).toBe(true);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Release' }).click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await creation.getByRole('textbox', { name: 'Name' }).fill('Release to withdraw');
  await creation.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: 'Web shop', exact: true }).click();
  await creation.getByRole('combobox', { name: 'Locale' }).click();
  await page.getByRole('option', { name: /^(English|en)$/ }).click();
  await creation.getByRole('checkbox', { name: 'Rollback file', exact: true }).check();
  await creation.getByRole('button', { name: 'Create', exact: true }).click();
  const history = page.getByRole('dialog', { name: 'Releases for Web shop' });
  await runJobs();
  await history.getByRole('button', { name: 'Confirm publication' }).click();
  const rollback = history.getByRole('button', { name: 'Roll back release', exact: true });
  await expect
    .poll(async () => {
      await runJobs();
      return rollback.count();
    })
    .toBe(1);
  await rollback.click();
  await expect(history.getByText('Unpublish', { exact: true })).toBeVisible();
  const submit = history.getByRole('button', { name: 'Submit rollback' });
  await expect(submit).toBeDisabled();
  await history
    .getByRole('textbox', { name: 'Rollback reason' })
    .fill('Withdraw the published product');
  await submit.click();
  await expect(history.getByText('Withdraw the published product', { exact: true })).toBeVisible();
  const file = history.getByRole('button', { name: 'Download rollback file' });
  await expect
    .poll(async () => {
      await runJobs();
      return file.count();
    })
    .toBe(1);
  const download = page.waitForEvent('download');
  await file.click();
  expect((await download).suggestedFilename()).toMatch(/^rollback-v1-.+\.json$/);
});

test('sets up a shopping feed and reports what it lacks', async ({ page }) => {
  await page.goto('/default/channels/web');
  await page.getByRole('button', { name: 'Deliveries' }).click();
  await page.getByRole('button', { name: 'New delivery target' }).click();
  const editor = page.getByRole('dialog', { name: 'New delivery target' });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Google feed');
  await editor
    .getByRole('combobox', { name: 'Format' })
    .selectOption({ label: 'Google Shopping (XML)' });
  await expect(editor.getByText('Google replaces its products')).toBeVisible();
  await editor.getByRole('radio', { name: /^Releases/ }).check();
  await expect(editor.getByText('Each release replaces the whole file')).toBeVisible();
  await editor.getByRole('radio', { name: /^Live data/ }).check();
  await expect(editor.getByRole('combobox', { name: 'Rollback tracking' })).toBeHidden();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();

  const target = page.getByRole('row').filter({ hasText: 'Google feed' });
  await target.getByRole('button', { name: 'Deliver now' }).click();
  await runJobs();
  await target.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('dialog', { name: 'Google feed' });
  await history.getByRole('button', { name: /Rejected records \([1-9]/ }).click();
  await expect(history.getByRole('row').filter({ hasText: 'image_link' }).first()).toContainText(
    'A required value is missing'
  );
});

test('marks a release and what is live in the history of a record', async ({ page }) => {
  const base = '/api/workspaces/default';
  const releaseName = `E2E History release ${Date.now()}`;
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}${path}`, { data });
    expect(response.ok()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: 'Trail Backpack 30L', exact: true }).click();
  await page.waitForURL(/\/catalog\/[^/]+\/[^/?]+/);
  const [entityType, entity] = new URL(page.url()).pathname.split('/').slice(-2);

  const target = await post('/channels/web/deliveries', {
    name: `History ${Date.now()}`,
    method: 'file',
    locale: 'en',
    follows: 'releases'
  });
  const release = await post('/channels/web/releases', {
    name: releaseName,
    locale: 'en',
    selection: { entity_type_id: entityType, ids: [entity] }
  });
  await runJobs();
  await post(`/channels/web/deliveries/${target.id}/run`, { release_id: release.id });
  await runJobs();

  await page
    .getByRole('navigation', { name: 'Record sections' })
    .getByRole('link', { name: 'History' })
    .click();
  const marker = page.getByRole('listitem').filter({ hasText: /contains v\d+/ });
  await expect(marker.filter({ hasText: releaseName })).toContainText('Web shop · en · contains v');
  await expect(
    page.getByRole('list', { name: 'Live in channels' }).getByText(releaseName)
  ).toHaveText(/^Live in channels: v\d+ via release .* · Web shop$/);
  await expect(page.getByText(/^Live · Web shop$/).first()).toBeVisible();

  // Another target of the channel follows live data
  const feed = await post('/channels/web/deliveries', {
    name: `Live ${Date.now()}`,
    method: 'file',
    locale: 'en'
  });
  await post(`/channels/web/deliveries/${feed.id}/run`, {});
  await runJobs();
  await page.reload();
  const live = page.getByRole('list', { name: 'Live in channels' });
  await expect(
    live.getByText(/^Live in channels: v\d+ via delivery · .*Web shop/).first()
  ).toBeVisible();
  await expect(live.getByText(releaseName)).toBeVisible();
  await expect(page.getByText(/^Live · .*Web shop/).first()).toBeVisible();

  await page.getByRole('link', { name: releaseName }).click();
  await expect(page.getByRole('dialog', { name: 'Releases for Web shop' })).toBeVisible();
});

test('makes a target of each kind, and only offers a release the one that follows releases', async ({
  page
}) => {
  const stamp = Date.now();
  const live = `Live feed ${stamp}`;
  const released = `Released shop ${stamp}`;
  await page.goto('/default/channels/web');
  await page.getByRole('button', { name: 'Deliveries' }).click();
  const create = async (name: string, follows: RegExp) => {
    await page.getByRole('button', { name: 'New delivery target' }).click();
    const editor = page.getByRole('dialog', { name: 'New delivery target' });
    await editor.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
    await editor.getByRole('textbox', { name: 'Locale' }).fill('en');
    // Nothing is chosen for the user
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor.getByRole('alert')).toHaveText('Choose where the content comes from.');
    await expect(editor.getByRole('radio', { name: /^Live data/ })).toBeFocused();
    await editor.getByRole('radio', { name: follows }).check();
    const schedule = editor.getByText('Schedule', { exact: true });
    await expect(schedule).toHaveCount(name === released ? 0 : 1);
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor).toBeHidden();
  };
  await create(live, /^Live data/);
  await create(released, /^Releases/);

  const row = page.getByRole('row').filter({ hasText: released });
  await expect(row.getByRole('button', { name: 'Deliver release' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Deliver now' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Edit' }).click();
  const saved = page.getByRole('dialog', { name: released });
  await expect(saved.getByText('This cannot be changed later.')).toBeVisible();
  await expect(saved.getByRole('radio')).toHaveCount(0);
  await saved.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Close' }).last().click();
  const targets = page.getByRole('region', { name: 'Delivery targets' }).getByRole('listitem');
  await expect(targets.filter({ hasText: released })).toContainText('Releases');
  await expect(targets.filter({ hasText: live })).toContainText('Live data');

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Release' }).click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await creation.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: 'Web shop', exact: true }).click();
  await creation.getByRole('combobox', { name: 'Locale' }).click();
  await page.getByRole('option', { name: /^(English|en)$/ }).click();
  await expect(creation.getByRole('checkbox', { name: released })).toBeEnabled();
  const refused = creation.getByRole('checkbox', { name: live });
  await expect(refused).toBeDisabled();
  await expect(refused).toHaveAccessibleDescription(
    'Follows live data, so it cannot be sent releases.'
  );
});

test('lets an administrator choose for a target that takes both', async ({ page }) => {
  const name = `Both ways ${Date.now()}`;
  const response = await page.request.post('/api/workspaces/default/channels/web/deliveries', {
    data: { name, method: 'file', locale: 'en' }
  });
  expect(response.ok()).toBe(true);
  const { id } = (await response.json()) as { id: string };
  // As one from before what targets follow was chosen
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  try {
    await db.deliveries.updateTarget({
      ...(await db.deliveries.getTargetById(id))!,
      follows: null
    });
  } finally {
    await db.core.close();
  }
  await page.goto('/default/channels');
  await page
    .getByRole('region', { name: 'Choose what these delivery targets follow' })
    .getByRole('link', { name })
    .click();
  await page.getByRole('button', { name: 'Deliveries' }).click();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('Needs a choice');
  await row.getByRole('button', { name: 'Edit' }).click();
  const editor = page.getByRole('dialog', { name });
  await editor.getByRole('radio', { name: /^Releases/ }).check();
  await expect(editor.getByText('keeps what it last received')).toBeVisible();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  await expect(row).not.toContainText('Needs a choice');
  await expect(row.getByRole('button', { name: 'Deliver now' })).toHaveCount(0);

  await page.goto('/default/settings/audit-log?kind=delivery_target');
  const events = page.getByRole('region', { name: 'Events' });
  await expect(
    events.getByRole('button', { name: new RegExp(`delivery target.*${name}`) })
  ).toBeVisible();
});
