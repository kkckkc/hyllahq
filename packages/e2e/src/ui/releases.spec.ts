import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createDeliveryJob } from '../../../server/src/domain/deliveries/deliveryJob';
import { createPublicationJob } from '../../../server/src/domain/releases/publicationJob';
import { createReleaseJob } from '../../../server/src/domain/releases/releaseJob';
import { addCondition } from '../support/conditions';
import { e2eEnv } from '../support/env';
import { pickOption } from '../support/dropdown';
import {
  createTarget,
  editTarget,
  fileForm,
  openTargets,
  pickSources,
  saveFile
} from '../support/targets';

const SLOW = { timeout: 20_000 };

const runJobs = async () => {
  const config = loadServerConfig(e2eEnv);
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [
      createReleaseJob(db),
      createPublicationJob(db, config),
      createDeliveryJob(db, config)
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

/** Deliveries that other specs left behind would each take the turn of a job that a test waits for. */
test.beforeAll(async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  try {
    const waiting = async () =>
      (
        await db.jobs.listRuns({
          jobType: 'delivery.channel',
          status: 'queued',
          limit: 1,
          offset: 0
        })
      ).total;
    for (let left = await waiting(); left > 0; left--) await runJobs();
  } finally {
    await db.core.close();
  }
});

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
  await creation.getByRole('checkbox', { name: 'Web file' }).check();
  await creation.getByRole('button', { name: 'Create', exact: true }).click();

  const history = page.getByRole('main');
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
  await creation.getByRole('radio', { name: /Snapshot only/ }).check();
  await creation.getByRole('combobox', { name: 'Channel' }).click();
  await page.getByRole('option', { name: 'Web shop', exact: true }).click();
  await expect(creation.getByText(/status Active/)).toBeVisible();
  await expect(creation.getByText(/records? match(es)? now/)).toBeVisible();
  await creation.getByRole('button', { name: 'Create', exact: true }).click();

  const releases = page.getByRole('main');
  const criteria = releases.getByRole('region', { name: 'Search criteria' });
  await expect(criteria.getByText(/status Active/)).toBeVisible();
  await runJobs();
  await expect(criteria.getByText(/products? matched/)).toBeVisible();
  await expect(criteria.getByText('The records are settled.', { exact: false })).toBeVisible();
  await releases.getByRole('link', { name: 'Releases', exact: true }).click();
  await releases.getByRole('link', { name: 'Active release', exact: true }).click();
  await expect(criteria).toBeVisible();
});

test('edits a copy of the criteria of a saved view, also of a release', async ({ page }) => {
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
    await creation.getByRole('combobox', { name: 'Criteria from' }).click();
    await page.getByRole('option', { name: `Saved view: ${viewName}` }).click();
    await expect(creation.getByText(/The release follows the view/)).toBeVisible();
    return creation;
  };
  const releases = page.getByRole('main');
  const criteria = releases.getByRole('region', { name: 'Search criteria' });

  const creation = await create('Copied criteria');
  await creation.getByRole('button', { name: 'Edit a copy of the criteria' }).click();
  await expect(creation.getByText(/The release follows the view/)).toBeHidden();
  const text = await addCondition(creation, 'Contains text (at least 3 characters)');
  await creation.getByRole('checkbox', { name: 'Edited file' }).check();
  const submit = creation.getByRole('button', { name: 'Create', exact: true });
  await expect(submit).toBeDisabled();
  await text.getByRole('textbox').fill('nothing is called this');
  await expect(creation.getByText('0 products match')).toBeVisible();
  await submit.click();

  await releases.getByRole('tab', { name: 'Settings', exact: true }).click();
  await expect(criteria.getByText(/matching “nothing is called this”/)).toBeVisible();
  await expect
    .poll(async () => {
      await runJobs();
      return releases.getByText('No records match the criteria.').count();
    }, SLOW)
    .toBeGreaterThan(0);
  const editing = page.getByRole('dialog', { name: 'Edit criteria' });
  await criteria.getByRole('button', { name: 'Edit criteria' }).click();
  await editing.getByRole('button', { name: /^Remove condition 2/ }).click();
  await expect(editing.getByText(/^[1-9]\d* products? match(es)?$/)).toBeVisible();
  await editing.getByRole('button', { name: 'Apply' }).click();
  await expect(editing).toBeHidden();
  await expect(criteria.getByText(/matching “nothing is called this”/)).toBeHidden();
  await expect(releases.getByText(/^[1-9]\d* products? match(es)?$/)).toBeVisible();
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
  // What is not applied changes nothing
  await criteria.getByRole('button', { name: 'Edit criteria' }).click();
  await editing.getByRole('button', { name: /^Remove condition 1/ }).click();
  await editing.getByRole('button', { name: 'Cancel' }).click();
  await expect(editing).toBeHidden();
  await expect(confirm).toBeEnabled();
  await criteria.getByRole('button', { name: 'Edit criteria' }).click();
  await editing.getByRole('button', { name: /^Remove condition 1/ }).click();
  await editing.getByRole('button', { name: 'Apply' }).click();
  await expect(confirm).toBeDisabled();
  await criteria.getByRole('button', { name: 'Undo changes' }).click();
  await expect(confirm).toBeEnabled();
});

test('configures a target rule and opens its rejection report', async ({ page }) => {
  await createTarget(page, 'Validated file', { updates: /^By hand/ });
  const settings = fileForm(page);
  await settings.getByRole('button', { name: 'Add rule' }).click();
  await pickOption(settings.getByRole('combobox', { name: 'Exported field of rule 1' }), 'Name');
  // The length and the values of a text only
  const length = settings.getByRole('spinbutton', { name: 'Max. length: Name' });
  const allowed = settings.getByRole('button', { name: 'Allowed values: Name' });
  await expect(length).toBeDisabled();
  await expect(allowed).toBeDisabled();
  await pickOption(settings.getByRole('combobox', { name: 'Value type: Name' }), 'Text');
  await length.fill('40');
  await allowed.click();
  const values = page.getByRole('dialog', { name: 'Allowed values: Name' });
  await values.getByRole('textbox', { name: 'Allowed value 1' }).fill('Small');
  await values.getByRole('button', { name: 'Add allowed value' }).click();
  await values.getByRole('textbox', { name: 'Allowed value 2' }).fill('Large');
  // What is left empty is not one of them
  await values.getByRole('button', { name: 'Add allowed value' }).click();
  await values.getByRole('button', { name: 'Apply' }).click();
  // Only taken over, and saved with the rest of the file
  await expect(page.getByText('Unsaved changes.')).toBeVisible();
  await expect(allowed).toHaveText('Small, Large');
  await saveFile(page);
  await page.reload();
  await expect(length).toHaveValue('40');
  await expect(allowed).toHaveText('Small, Large');

  await page.getByRole('button', { name: 'Deliver now' }).click();
  await expect(page.getByText(/ · Queued/)).toBeVisible();
  await runJobs();
  const history = page.getByRole('region', { name: 'History' });
  await history.getByRole('button', { name: /Rejected records \([1-9]/ }).click();
  const report = page.getByRole('dialog', { name: 'Validated file' });
  await expect(report.getByRole('heading', { name: 'Rejection report' })).toBeVisible();
  await expect(
    report.getByRole('row').filter({ hasText: 'Value is outside the allowed list' }).first()
  ).toBeVisible();
});

test('saves the file layout of a delivery target', async ({ page }) => {
  await createTarget(page, 'Own layout', { updates: /^By hand/ });
  const saved = fileForm(page);
  const names = saved.getByRole('textbox', { name: /^Name of column/ });
  await saved.getByRole('tab', { name: 'Manual' }).click();
  await names.fill('sku');
  // A look at the other layout keeps the columns
  await saved.getByRole('tab', { name: 'Automatic' }).click();
  await expect(names).toHaveCount(0);
  await saved.getByRole('tab', { name: 'Manual' }).click();
  await expect(names).toHaveValue('sku');
  await saved.getByRole('button', { name: /^Suggested columns/ }).click();
  await page.getByRole('menuitem', { name: 'Add all fields' }).click();
  await saveFile(page);

  await page.reload();
  await expect(names.first()).toHaveValue('sku');
  expect(await names.count()).toBeGreaterThan(1);
  await expect(page.getByText('Unsaved changes.')).toHaveCount(0);

  // In another order, and back to what is saved
  await saved.getByRole('button', { name: 'Move sku down' }).click();
  await expect(names.nth(1)).toHaveValue('sku');
  await expect(page.getByText('Unsaved changes.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit: Destination' })).toHaveCount(0);
  await saved.getByRole('button', { name: 'Discard' }).click();
  await expect(names.first()).toHaveValue('sku');
  // Not saved before every column has something to take its values from
  await saved.getByRole('button', { name: 'Add column' }).click();
  await names.last().fill('kind');
  await saved.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Unsaved changes.')).toBeVisible();
  const source = saved.getByRole('combobox', { name: 'Channel field for kind' });
  expect(await saved.evaluate((form: HTMLFormElement) => form.checkValidity())).toBe(false);
  await pickOption(source, 'Fixed text');
  await expect(saved.getByRole('textbox', { name: 'Fixed text' })).toBeVisible();
  expect(await saved.evaluate((form: HTMLFormElement) => form.checkValidity())).toBe(true);
  await saved.getByRole('button', { name: 'Discard' }).click();
  // Dragged by its handle
  const handles = saved.locator('[data-move-id] td:first-child > span');
  // Both rows are in view first, as no drag starts when the page scrolls under the pressed pointer
  await handles.first().scrollIntoViewIfNeeded();
  await handles.nth(1).dragTo(handles.first());
  await expect(names.nth(1)).toHaveValue('sku');
});

test('rolls a release back on all its channels, with one reason', async ({ page }) => {
  test.slow();
  const base = '/api/workspaces/default';
  const stamp = Date.now();
  const code = `resale_${stamp}`;
  const post = async (path: string, data: unknown) =>
    expect(await page.request.post(`${base}${path}`, { data })).toBeOK();
  await page.goto('/');
  await post('/channels', { code, label: `Resale ${stamp}`, locale_codes: ['en'] });
  const [shop, resale] = [`Shop file ${stamp}`, `Resale file ${stamp}`];
  const target = { method: 'file', locale: 'en', follows: 'releases' };
  await post('/channels/web/deliveries', { ...target, name: shop, rollback: 'empty' });
  await post(`/channels/${code}/deliveries`, { ...target, name: resale, rollback: 'empty' });
  // One that is not tracked is left as it is
  const untracked = `Untracked ${stamp}`;
  const left = await page.request.post(`${base}/channels/${code}/deliveries`, {
    data: { ...target, name: untracked }
  });
  const { id: leftId } = (await left.json()) as { id: string };
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Release' }).click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  const name = `Withdrawn ${stamp}`;
  await creation.getByRole('textbox', { name: 'Name' }).fill(name);
  for (const one of [shop, resale, untracked]) {
    await creation.getByRole('checkbox', { name: one }).check();
  }
  await creation.getByRole('button', { name: 'Create', exact: true }).click();
  const main = page.getByRole('main');
  await runJobs();
  await main.getByRole('button', { name: 'Confirm publication' }).click();
  const rollback = main.getByRole('button', { name: 'Roll back release', exact: true });
  await expect
    .poll(async () => {
      await runJobs();
      return rollback.count();
    }, SLOW)
    .toBe(1);
  await rollback.click();
  const undo = page.getByRole('dialog', { name: /^Roll back r\d+/ });
  await expect(undo.getByText('Unpublish', { exact: true })).toHaveCount(2);
  await expect(undo.getByText('Left out: Rollback tracking is off for this target')).toBeVisible();
  // A channel stands for all of its targets
  const channel = undo.getByRole('checkbox', { name: new RegExp(`^Resale ${stamp}`) });
  await undo.getByRole('checkbox', { name: untracked }).uncheck();
  await expect(channel).toHaveAttribute('aria-checked', 'mixed');
  await expect(undo.getByText(/^Left out/)).toHaveCount(0);
  await channel.click();
  await expect(undo.getByRole('checkbox', { name: untracked })).toBeChecked();

  const submit = undo.getByRole('button', { name: 'Submit rollback' });
  await expect(submit).toBeDisabled();
  await undo.getByRole('textbox', { name: 'Rollback reason' }).fill('Withdraw the product');
  await submit.click();
  await expect(
    main.getByRole('heading', { name: new RegExp(`^Rollback of r\\d+ · ${name}$`) })
  ).toBeVisible();
  await expect(main.getByText('Withdraw the product', { exact: true })).toBeVisible();
  const files = main.getByRole('button', { name: 'Download rollback file' });
  await expect
    .poll(async () => {
      await runJobs();
      return files.count();
    }, SLOW)
    .toBe(2);
  const download = page.waitForEvent('download');
  await files.first().click();
  expect((await download).suggestedFilename()).toMatch(/^rollback-v1-.+\.json$/);

  await main.getByRole('link', { name: /^Open r\d+, which it undoes$/ }).click();
  await expect(main.getByRole('heading', { name, exact: true, level: 1 })).toBeVisible();
  await page.goto('/default/releases');
  const row = main.getByRole('row').filter({ hasText: 'Withdraw the product' });
  await expect(row).toContainText(`Rollback of r`);
  await main.getByRole('tab', { name: /^Rolled back/ }).click();
  await main.getByRole('searchbox', { name: 'Search by name or number' }).fill(name);
  await expect(page).toHaveURL(/group=rolled_back/);
  await expect(page).toHaveURL(/q=/);
  await expect(main.getByRole('row')).toHaveCount(2);
  const undone = main.getByRole('row').filter({ hasText: name });
  await expect(undone).toContainText(/rolled back by r\d+/);
  await undone.getByRole('link', { name, exact: true }).click();
  await expect(main.getByRole('status').first()).toHaveText('Rolled back');
  // The way back is to the list as it was
  await main.getByRole('link', { name: 'Releases', exact: true }).click();
  await expect(main.getByRole('tab', { name: /^Rolled back/ })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await expect(main.getByRole('searchbox')).toHaveValue(name);
  await main.getByRole('searchbox').fill('Withdraw nothing');
  await expect(main.getByText('No releases match.')).toBeVisible();
  await main.getByRole('tab', { name: /^All/ }).click();
  await main.getByRole('searchbox').fill('');
  await expect(row).toContainText(`Resale ${stamp}`);

  // It still holds the product, which other tests expect to be live in the web shop only
  await expect(await page.request.delete(`${base}/channels/${code}/deliveries/${leftId}`)).toBeOK();
});

test('sets who signs releases off, under Settings', async ({ page }) => {
  const base = '/api/workspaces/default';
  const label = `Release approver ${Date.now()}`;
  await page.goto('/default/settings');
  await page.getByRole('link', { name: 'Release sign-off', exact: true }).click();
  const main = page.getByRole('main');
  const role = main.getByRole('combobox', { name: 'Role required for sign-off' });
  const above = main.getByRole('spinbutton', { name: /^Require sign-off above/ });
  const save = main.getByRole('button', { name: 'Save' });
  await expect(role).toContainText('No sign-off');
  await expect(above).toBeHidden();
  // None of the roles that come with a workspace can approve
  await expect(main.getByText('No role can sign off releases yet.')).toBeVisible();
  const created = await page.request.post(`${base}/roles`, {
    data: { label, capabilities: ['workspace.view', 'data.view', 'data.approve'] }
  });
  await expect(created).toBeOK();
  const { id } = await created.json();
  try {
    await page.reload();
    await role.click();
    await page.getByRole('option', { name: label }).click();
    await above.fill('100');
    await save.click();
    await expect(page.getByText('Release sign-off saved')).toBeVisible();
    await page.reload();
    await expect(above).toHaveValue('100');
  } finally {
    // Other tests release without anyone to approve
    const cleared = await page.request.put(`${base}/release-policy`, { data: { policy: null } });
    await expect(cleared).toBeOK();
    await expect(await page.request.delete(`${base}/roles/${id}`)).toBeOK();
  }
});

test('sets up a shopping feed and reports what it lacks', async ({ page }) => {
  await openTargets(page);
  await page.getByRole('button', { name: 'Add target' }).click();
  const form = page.getByRole('form', { name: 'New delivery target' });
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill('Google feed');
  await pickOption(form.getByRole('combobox', { name: 'Format' }), 'Google Shopping (XML)');
  await expect(form.getByText('Google replaces its products')).toBeVisible();
  await form.getByRole('button', { name: 'Continue' }).click();
  await form.getByRole('radio', { name: /^By releases/ }).check();
  await expect(form.getByText('Each release updates its products in the file')).toBeVisible();
  await form.getByRole('radio', { name: /^By hand/ }).check();
  await expect(form.getByRole('combobox', { name: 'Rollback tracking' })).toBeHidden();
  await form.getByRole('button', { name: 'Continue' }).click();
  await form.getByRole('button', { name: 'Create target' }).click();

  await expect(page.getByRole('button', { name: 'Deliver now' })).toBeDisabled();
  await pickSources(page, {
    title: 'Name',
    description: 'Name',
    link: 'Name',
    availability: 'Name',
    price: 'List price',
    // Which not every product has
    image_link: 'Nutrition facts (per 100 g)'
  });
  await saveFile(page);
  await page.getByRole('button', { name: 'Deliver now' }).click();
  await expect(page.getByText(/ · Queued/)).toBeVisible();
  await runJobs();
  await page
    .getByRole('region', { name: 'History' })
    .getByRole('button', { name: /Rejected records \([1-9]/ })
    .click();
  const report = page.getByRole('dialog', { name: 'Google feed' });
  await expect(report.getByRole('row').filter({ hasText: 'image_link' }).first()).toContainText(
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
  await expect(page.getByText(/^Live · .*Web shop$/).first()).toBeVisible();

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
  await expect(page).toHaveURL(/\/default\/releases\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(releaseName);
});

test('makes a target of each kind, and only offers a release the one that follows releases', async ({
  page
}) => {
  const stamp = Date.now();
  const live = `Live feed ${stamp}`;
  const released = `Released shop ${stamp}`;
  await createTarget(page, live, { updates: /^By hand/ });
  await createTarget(page, released, { updates: /^By releases/ });

  await expect(page.getByRole('button', { name: 'Deliver release' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deliver now' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Edit: Updates' }).click();
  const updates = page.getByRole('dialog');
  await expect(updates.getByText(/Releases or not cannot be changed later/)).toBeVisible();
  await expect(updates.getByRole('radio')).toHaveCount(0);
  await updates.getByRole('button', { name: 'Cancel' }).click();
  await openTargets(page);
  await expect(page.getByRole('row').filter({ hasText: released })).toContainText('By releases');
  await expect(page.getByRole('row').filter({ hasText: live })).toContainText('By hand');

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Release' }).click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await expect(creation.getByRole('checkbox', { name: released })).toBeEnabled();
  const refused = creation.getByRole('checkbox', { name: live });
  await expect(refused).toBeDisabled();
  await expect(refused).toHaveAccessibleName(/Follows live data, so it cannot be sent releases\./);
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
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByText(/^Needs a choice/)).toBeVisible();
  await editTarget(page, 'Updates', async dialog => {
    await dialog.getByRole('radio', { name: /^By releases/ }).check();
    await expect(dialog.getByText('keeps what it last received')).toBeVisible();
  });
  await expect(page.getByText(/^Needs a choice/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Deliver now' })).toHaveCount(0);

  await page.goto('/default/settings/audit-log?kind=delivery_target');
  const events = page.getByRole('region', { name: 'Events' });
  await expect(
    events.getByRole('button', { name: new RegExp(`delivery target.*${name}`) })
  ).toBeVisible();
});

test('adds a release to a feed, and takes its products off again', async ({ page }) => {
  test.slow();
  const api = '/api/workspaces/default/channels/web';
  const name = `Released feed ${Date.now()}`;
  const text = (column: string, value: string) => ({
    name: column,
    source: { type: 'text', value }
  });
  const created = await page.request.post(`${api}/deliveries`, {
    data: {
      name,
      method: 'file',
      format: 'openai_jsonl',
      locale: 'en',
      follows: 'releases',
      output_template: [
        { name: 'title', source: { type: 'entity_id' } },
        text('description', 'A product'),
        text('url', 'https://shop.example/p'),
        text('image_url', 'https://shop.example/p.jpg'),
        text('brand', 'Acme'),
        text('seller_name', 'Acme Store'),
        text('availability', 'in_stock'),
        text('price', '12.00 USD'),
        text('target_countries', 'US'),
        text('store_country', 'US')
      ]
    }
  });
  expect(created.ok()).toBe(true);
  const { id } = (await created.json()) as { id: string };

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('tab', { name: /^Active/ }).click();
  const boxes = page.getByRole('checkbox', { name: /^Select (?!all)/ });
  await expect(boxes.nth(1)).toBeVisible();

  const history = page.getByRole('main');
  const feedRow = history.getByRole('row').filter({ hasText: name });
  const release = async (index: number, action?: string) => {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('tab', { name: /^Active/ }).click();
    await boxes.nth(index).check();
    await page.getByRole('button', { name: 'Release' }).click();
    await page.getByRole('menuitem', { name: 'Create release' }).click();
    const creation = page.getByRole('dialog', { name: 'Create release' });
    await creation.getByRole('radio', { name: /Only the 1 selected record/ }).check();
    await creation.getByRole('textbox', { name: 'Name' }).fill(`${name} ${index} ${action ?? ''}`);
    if (action !== undefined) {
      await creation.getByRole('combobox', { name: 'What the release does' }).click();
      await page.getByRole('option', { name: action }).click();
      await expect(creation.getByRole('combobox', { name: 'Products to send' })).toHaveCount(0);
    }
    await creation.getByRole('checkbox', { name }).check();
    await creation.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(history.getByText('Checking products', { exact: true })).toBeVisible();
    await runJobs();
    await expect(history.getByText('Ready to confirm', { exact: true })).toBeVisible(SLOW);
    // Records sent, unchanged, taken off and held afterwards
    const effect = (await feedRow.getByRole('cell').nth(2).textContent())!;
    const counts = [
      /Sends (\d+)/,
      /(\d+) unchanged/,
      /takes off (\d+)/i,
      /(\d+) held afterwards/
    ].map(part => Number(part.exec(effect)?.[1] ?? 0));
    await history.getByRole('button', { name: 'Confirm publication' }).click();
    await expect
      .poll(async () => {
        await runJobs();
        return feedRow.getByText('Sent', { exact: false }).count();
      }, SLOW)
      .toBe(1);
    const runs = (await (await page.request.get(`${api}/deliveries/${id}/runs`)).json()) as {
      id: string;
      status: string;
    }[];
    expect(runs[0]?.status).toBe('succeeded');
    const file = await page.request.get(`${api}/deliveries/${id}/runs/${runs[0]!.id}/file`);
    const lines = (await file.text()).split('\n').filter(line => line !== '');
    return { counts, lines };
  };

  const first = await release(0);
  expect(first.counts).toEqual([first.lines.length, 0, 0, first.lines.length]);
  const second = await release(1);
  const added = second.lines.length - first.lines.length;
  expect(added).toBeGreaterThan(0);
  expect(second.counts).toEqual([added, 0, 0, second.lines.length]);
  expect(second.lines).toEqual(expect.arrayContaining(first.lines));

  const removed = await release(1, 'Take the products off the targets');
  expect(removed.counts).toEqual([0, 0, added, first.lines.length]);
  expect(removed.lines.sort()).toEqual(first.lines.sort());
});

test('goes to several channels, is sent again where it failed, and is made anew', async ({
  page
}) => {
  test.slow();
  const base = '/api/workspaces/default';
  const stamp = Date.now();
  const send = async (method: 'post' | 'patch', path: string, data: unknown) => {
    const response = await page.request[method](`${base}${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as { id: string };
  };
  const [shop, partner] = [`Shop ${stamp}`, `Partner ${stamp}`];
  const code = `partner_${stamp}`;
  await page.goto('/');
  await send('post', '/channels', { code, label: `Partners ${stamp}`, locale_codes: ['en'] });
  const file = { method: 'file', locale: 'en', follows: 'releases' };
  await send('post', '/channels/web/deliveries', { ...file, name: shop });
  const late = await send('post', `/channels/${code}/deliveries`, { ...file, name: partner });
  const enable = (enabled: boolean) =>
    send('patch', `/channels/${code}/deliveries/${late.id}`, { enabled });

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
  await page.getByRole('button', { name: 'Release' }).click();
  await page.getByRole('menuitem', { name: 'Create release' }).click();
  const creation = page.getByRole('dialog', { name: 'Create release' });
  await creation.getByRole('textbox', { name: 'Name' }).fill(`Launch ${stamp}`);
  await creation
    .getByRole('group', { name: 'Web shop' })
    .getByRole('checkbox', { name: shop })
    .check();
  await creation
    .getByRole('group', { name: `Partners ${stamp}` })
    .getByRole('checkbox', { name: partner })
    .check();
  await creation.getByRole('button', { name: 'Create', exact: true }).click();

  const releases = page.getByRole('main');
  const status = releases.getByRole('status').first();
  await expect(status).toHaveText('Checking products');
  await runJobs();
  await expect(status).toHaveText('Ready to confirm');
  const plan = releases.getByRole('region', { name: 'Delivery plan' });
  await expect(plan.getByRole('row').filter({ hasText: shop })).toContainText('Web shop');
  const partners = plan.getByRole('row').filter({ hasText: `Partners ${stamp}` });
  await expect(partners).toContainText(partner);
  await releases.getByRole('button', { name: 'Confirm publication' }).click();
  await runJobs();
  await expect(status).toHaveText('Queued for publication');

  const finish = (state: string) =>
    expect
      .poll(async () => {
        await runJobs();
        return status.textContent();
      }, SLOW)
      .toBe(state);
  await enable(false);
  await finish('Partly delivered');
  await expect(partners).toContainText('Unavailable or failed');
  await enable(true);
  await releases.getByRole('button', { name: 'Send failed targets again' }).click();
  await finish('Published');
  await expect(partners).toContainText('Sent');

  await releases.getByRole('button', { name: 'Make a new release from this one' }).click();
  const copying = page.getByRole('dialog', { name: /^New release from r\d+/ });
  await expect(copying.getByRole('checkbox', { name: shop })).toBeChecked();
  await expect(copying.getByRole('checkbox', { name: partner })).toBeChecked();
  await copying.getByRole('textbox', { name: 'Name' }).fill(`Relaunch ${stamp}`);
  await copying.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(copying).toBeHidden();
  await expect(
    releases.getByRole('heading', { name: `Relaunch ${stamp}`, level: 1 })
  ).toBeVisible();
  await finish('Ready to confirm');
});

test('plans a release on its page, leaves out what is held back, and follows it there', async ({
  page
}) => {
  test.slow();
  const base = '/api/workspaces/default';
  const stamp = Date.now();
  const catalog = `outlet_${stamp}`;
  const channel = `outlet_${stamp}`;
  await page.goto('/');
  const send = async (path: string, data: unknown) =>
    await expect(await page.request.post(`${base}${path}`, { data })).toBeOK();
  await send('/catalogs', { code: catalog, label: `Outlet ${stamp}` });
  await send('/channels', {
    code: channel,
    label: `Outlet ${stamp}`,
    catalog_code: catalog,
    locale_codes: ['en']
  });
  const file = { method: 'file', locale: 'en', follows: 'releases' };
  await send('/channels/web/deliveries', { ...file, name: `Page shop ${stamp}` });
  await send(`/channels/${channel}/deliveries`, { ...file, name: `Page outlet ${stamp}` });

  await page.goto('/default/releases');
  await page.getByRole('button', { name: 'New release' }).click();
  const form = page.getByRole('form', { name: 'New release' });
  const preview = page.getByRole('region', { name: 'Preview' });
  const [formBox, previewBox] = [await form.boundingBox(), await preview.boundingBox()];
  expect(previewBox!.x).toBeGreaterThanOrEqual(formBox!.x + formBox!.width);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(/\/default\/releases$/);
  await page.getByRole('button', { name: 'New release' }).click();
  await expect(preview).toContainText('Choose at least one delivery target');
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill(`Planned ${stamp}`);
  await form.getByRole('combobox', { name: 'Entity type' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await form.getByRole('checkbox', { name: `Page shop ${stamp}` }).check();
  await form.getByRole('checkbox', { name: `Page outlet ${stamp}` }).check();
  // Nothing is in the catalog of the outlet, which is not a blocker
  const outlet = preview.getByRole('listitem').filter({ hasText: `Outlet ${stamp}` });
  await expect(outlet).toContainText(/(\d+) products · \1 not in its assortment/);
  const exclude = preview.getByRole('button', { name: /^Exclude / }).first();
  const product = (await exclude.getAttribute('aria-label'))!.replace('Exclude ', '');
  await exclude.click();
  await expect(
    preview.getByRole('button', { name: `Include ${product} again`, exact: true })
  ).toBeVisible();
  await form.getByRole('button', { name: 'Create release' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toContainText(`Planned ${stamp}`);
  const status = page.getByRole('main').getByRole('status').first();
  await runJobs();
  await expect(status).toHaveText('Ready to confirm', SLOW);
  // What can be changed is apart from what the release comes to
  await expect(page.getByRole('region', { name: 'Settings', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\?tab=settings$/);
  await expect(page.getByRole('region', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  const blockers = page.getByRole('region', { name: 'Blockers' });
  const outside = blockers.getByText(/times a product is not in the assortment of a channel$/);
  await outside.click();
  await expect(blockers.getByText(/Not in the catalog of the channel/).first()).toBeVisible();
  await outside.click();
  const confirm = page.getByRole('button', { name: 'Confirm publication' });
  await expect(confirm).toBeEnabled();
  await blockers
    .getByRole('button', { name: /^Exclude / })
    .first()
    .click();
  await expect(confirm).toBeDisabled();
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(status).toHaveText('Checking products');
  await runJobs();
  await expect(status).toHaveText('Ready to confirm', SLOW);
  await expect(page.getByRole('region', { name: 'Sign-off' })).toContainText(
    'The sign-off policy decides when the release is confirmed.'
  );
  const changes = page.getByRole('region', { name: 'Changes', exact: true });
  await expect(changes).toContainText('Added');
  await changes.getByRole('searchbox', { name: 'Find a product' }).fill('no such product');
  await expect(changes).toContainText('No changes match.');
  await changes.getByRole('searchbox', { name: 'Find a product' }).fill('');
  await expect(changes).toContainText('Added');
  await expect(changes).toContainText(/1–10 of \d+/);
  await changes.getByRole('button', { name: 'Next page' }).click();
  await expect(changes).toContainText(/11–\d+ of \d+/);
  await confirm.click();
  await expect
    .poll(async () => {
      await runJobs();
      return status.textContent();
    }, SLOW)
    .toMatch(/^(Published|Partly delivered)$/);

  await openTargets(page);
  await page
    .getByRole('region', { name: 'Releases', exact: true })
    .getByRole('listitem')
    .getByRole('link', { name: new RegExp(`Planned ${stamp}$`) })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(`Planned ${stamp}`);
});

test('shows releases to a viewer without anything to change them', async ({ page, browser }) => {
  const base = '/api/workspaces/default';
  const stamp = Date.now();
  const username = `release-viewer-${stamp}`;
  const password = 'orange-kettle-42';
  await page.goto('/');
  const send = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { data });
    await expect(response).toBeOK();
    return response.json();
  };
  const target = await send(`${base}/channels/web/deliveries`, {
    name: `Viewed ${stamp}`,
    method: 'file',
    locale: 'en',
    follows: 'releases'
  });
  const types = await (await page.request.get(`${base}/entity-types`)).json();
  const release = await send(`${base}/releases`, {
    name: `Viewed ${stamp}`,
    selection: {
      entity_type_id: types.find((type: { label: string }) => type.label === 'Product').id,
      record_filter: { match: 'all', conditions: [] }
    },
    options: { timing: { mode: 'now' }, targets: [target.id] }
  });
  await runJobs();
  const user = await send('/api/users', { username, display_name: 'Release viewer', password });
  await expect(
    await page.request.put(`${base}/members/${user.id}`, { data: { roles: ['viewer'] } })
  ).toBeOK();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const viewer = await context.newPage();
  await viewer.goto('/login');
  await viewer.getByLabel('Username or email').fill(username);
  await viewer.getByLabel('Password', { exact: true }).fill(password);
  await viewer.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(viewer).toHaveURL(/\/default$/);
  const menu = viewer.getByRole('navigation', { name: 'Main' });
  await menu.getByRole('link', { name: 'Data in & out' }).click();
  await menu.getByRole('link', { name: 'Releases', exact: true }).click();
  await expect(viewer.getByRole('button', { name: 'New release' })).toHaveCount(0);
  await viewer
    .getByRole('table')
    .getByRole('link', { name: `Viewed ${stamp}` })
    .click();
  await expect(viewer.getByRole('heading', { level: 1 })).toContainText(`Viewed ${stamp}`);
  await expect(viewer.getByRole('main').getByRole('status').first()).toHaveText('Ready to confirm');
  await expect(viewer.getByRole('region', { name: 'Blockers' })).toBeVisible();
  await expect(
    viewer
      .getByRole('main')
      .getByRole('button', { name: /^(Confirm|Check again|Cancel release|Make a new|Exclude)/ })
  ).toHaveCount(0);
  expect(viewer.url()).toContain(release.id);
  await context.close();
});
