import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addCondition } from '../support/conditions';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createReadinessEvaluator } from '../../../server/src/domain/readiness/readinessEvaluator';
import { pickOption } from '../support/dropdown';
import { e2eEnv } from '../support/env';
import { createTarget, fileForm, pickSources, saveFile } from '../support/targets';

/** What the job server does after a change, which does not run here. */
const evaluateReadiness = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const evaluator = createReadinessEvaluator({ db, pollIntervalMs: 5 });
  try {
    while ((await evaluator.tick()) > 0);
  } finally {
    await db.core.close();
  }
};

test('shows the channels under their catalogs and opens one', async ({ page }) => {
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Main' });
  await menu.getByRole('link', { name: 'Data in & out' }).click();
  await menu.getByRole('link', { name: 'Catalogs & channels' }).click();
  await expect(page).toHaveURL(/\/default\/channels$/);

  const retail = page.getByRole('region', { name: 'Retail' });
  await expect(retail.getByText(/^\d+ of \d+ records$/)).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Global' }).getByRole('link', { name: 'Print catalogue' })
  ).toBeVisible();

  await retail.getByRole('link', { name: 'Web shop' }).click();
  await expect(page).toHaveURL(/\/default\/channels\/web$/);
  await expect(page.getByRole('heading', { name: 'Web shop', level: 1 })).toBeVisible();
  await page.getByRole('tab', { name: 'Products and content' }).click();
  const products = page.getByRole('region', { name: 'Products', exact: true });
  await expect(products.getByRole('link', { name: 'Retail' })).toBeVisible();
  // The entry stays marked on the page of a channel
  await expect(menu.getByRole('link', { name: 'Catalogs & channels' })).toHaveAttribute(
    'data-status',
    'active'
  );
});

test('adds a catalog and a channel in it, and removes both', async ({ page }) => {
  await page.goto('/default/channels');
  await page.getByRole('button', { name: 'New catalog' }).click();
  const creation = page.getByRole('dialog');
  await creation.getByRole('textbox', { name: 'Name' }).fill('Overview market');
  await creation.getByRole('button', { name: 'Create catalog' }).click();

  const catalog = page.getByRole('region', { name: 'Overview market' });
  await catalog.getByRole('button', { name: 'New channel in Overview market' }).click();
  await expect(creation.getByRole('combobox', { name: 'Catalog' })).toHaveText(
    'Overview market (overview_market)'
  );
  await creation.getByRole('textbox', { name: 'Name', exact: true }).fill('Overview outlet');
  await creation.getByRole('button', { name: 'Create channel' }).click();
  // The rest is set on the page of the channel, which opens
  await expect(page).toHaveURL(/\/channels\/overview_outlet\?tab=products$/);
  await expect(page.getByRole('heading', { name: 'Overview outlet', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: /^Delete channel/ }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/default\/channels$/);
  await expect(catalog.getByRole('link', { name: 'Overview outlet' })).toHaveCount(0);

  await catalog.getByRole('link', { name: 'Overview market', exact: true }).click();
  await expect(page).toHaveURL(/\/default\/channels\/catalogs\/overview_market$/);
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: /^Delete/ }).click();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(catalog).toHaveCount(0);
});

test('shows a catalog on a page of its own', async ({ page, browser }) => {
  const stamp = Date.now();
  await page.goto('/default/channels');
  await page
    .getByRole('region', { name: 'Retail' })
    .getByRole('link', { name: 'Retail', exact: true })
    .click();
  await expect(page).toHaveURL(/\/default\/channels\/catalogs\/retail$/);
  await expect(page.getByRole('heading', { name: 'Retail', level: 1 })).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Catalogs & channels' })
  ).toHaveAttribute('data-status', 'active');

  // From one of its channels, and back
  const channels = page.getByRole('region', { name: 'Channels', exact: true });
  await channels.getByRole('link', { name: 'Web shop' }).click();
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Retail' })
    .click();
  await expect(page.getByRole('heading', { name: 'Retail', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Values that differ in Retail' })).toBeVisible();

  // A link opens as many records as it says
  const link = page
    .getByRole('region', { name: 'Ready for each channel' })
    .getByRole('link', { name: /\d+ incomplete$/ })
    .first();
  const count = Number((await link.getAttribute('aria-label'))!.match(/(\d+) incomplete$/)?.[1]);
  expect(count).toBeGreaterThan(0);
  const response = page.waitForResponse(
    one => one.url().includes('/entities/search') && one.url().includes('completeness')
  );
  await link.click();
  expect((await (await response).json()).total).toBe(count);
  await page.goBack();

  const outlet = `Catalog outlet ${stamp}`;
  await channels.getByRole('button', { name: 'New channel' }).click();
  const creation = page.getByRole('dialog');
  await expect(creation.getByRole('combobox', { name: 'Catalog' })).toHaveText('Retail (retail)');
  await creation.getByRole('textbox', { name: 'Name', exact: true }).fill(outlet);
  await creation.getByRole('button', { name: 'Create channel' }).click();
  await expect(page.getByRole('heading', { name: outlet, level: 1 })).toBeVisible();
  await page.goto('/default/channels/catalogs/retail');
  await channels.getByRole('link', { name: outlet }).click();
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: /^Delete channel/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/default\/channels$/);

  // Someone who may only look sees the page, and nothing to change it with
  const username = `catalog-viewer-${stamp}`;
  const password = 'orange-kettle-42';
  const created = await page.request.post('/api/users', {
    data: { username, display_name: 'Catalog viewer', password }
  });
  await expect(created).toBeOK();
  const { id } = await created.json();
  await expect(
    await page.request.put(`/api/workspaces/default/members/${id}`, { data: { roles: ['viewer'] } })
  ).toBeOK();
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const viewer = await context.newPage();
  await viewer.goto('/login');
  await viewer.getByLabel('Username or email').fill(username);
  await viewer.getByLabel('Password', { exact: true }).fill(password);
  await viewer.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(viewer).toHaveURL(/\/default$/);
  await viewer.goto('/default/channels/catalogs/retail');
  await expect(viewer.getByRole('region', { name: 'Ready for each channel' })).toBeVisible();
  await expect(
    viewer.getByRole('main').getByRole('button', { name: /^(Edit|Delete|New channel)/ })
  ).toHaveCount(0);
  await context.close();
});

test('channels follow the market of their catalog until they have their own', async ({ page }) => {
  const stamp = Date.now();
  const name = `Market ${stamp}`;
  const code = `market_${stamp}`;
  const api = '/api/workspaces/default';
  await expect(
    await page.request.post(`${api}/catalogs`, { data: { code, label: name } })
  ).toBeOK();
  await page.goto(`/default/channels/catalogs/${code}`);
  const market = page.getByRole('region', { name: 'Market', exact: true });
  const dialog = page.getByRole('dialog');
  const affected = dialog.getByRole('region', { name: 'What changes when you save' });

  await market.getByRole('button', { name: 'Edit market' }).click();
  await dialog.getByRole('combobox', { name: 'Country' }).selectOption({ label: 'Sweden' });
  await dialog.getByRole('checkbox', { name: 'English' }).check();
  await dialog.getByRole('textbox', { name: /^Currencies/ }).fill('SEK');
  await dialog.getByRole('combobox', { name: 'Size system' }).selectOption('EU');
  await expect(affected).toHaveText('No channel changes on save.');
  await dialog.getByRole('button', { name: 'Save market' }).click();
  await expect(dialog).toBeHidden();
  await expect(market.getByText('Sweden')).toBeVisible();

  // Also without a channel, the overview shows it
  await page.goto('/default/channels');
  const section = page.getByRole('region', { name, exact: true });
  await expect(section.getByText('Sweden')).toBeVisible();
  await expect(section.getByText('SEK')).toBeVisible();

  await section.getByRole('button', { name: `New channel in ${name}` }).click();
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(`Shop ${stamp}`);
  await expect(
    dialog.getByRole('radiogroup', { name: 'Locales' }).getByRole('radio', { name: /^From the/ })
  ).toBeChecked();
  await dialog.getByRole('button', { name: 'Create channel' }).click();
  await expect(dialog).toBeHidden();

  await page.goto(`/default/channels/catalogs/${code}`);
  await market.getByRole('button', { name: 'Edit market' }).click();
  await dialog.getByRole('checkbox', { name: 'English' }).uncheck();
  await dialog.getByRole('textbox', { name: /^Currencies/ }).fill('EUR, SEK');
  await expect(affected).toContainText(
    `Shop ${stamp}: removes English; currencies change from SEK to EUR, SEK`
  );
  await dialog.getByRole('checkbox', { name: 'English' }).check();
  await dialog.getByRole('button', { name: 'Save market' }).click();
  await expect(dialog).toBeHidden();

  await page
    .getByRole('region', { name: 'Channels', exact: true })
    .getByRole('link', { name: `Shop ${stamp}` })
    .click();
  await page.getByRole('tab', { name: 'Products and content' }).click();
  const scope = page.getByRole('region', { name: 'Languages and currencies' });
  await expect(scope.getByText('EUR, SEK')).toBeVisible();
  await expect(scope.getByText('From the catalog')).toHaveCount(2);
  await scope.getByRole('button', { name: /^Edit/ }).click();
  await dialog
    .getByRole('radiogroup', { name: 'Currencies' })
    .getByRole('radio', { name: /^Set on the channel/ })
    .check();
  await dialog.getByRole('textbox', { name: /^Currencies/ }).fill('NOK');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(scope.getByText('NOK')).toBeVisible();
  await expect(scope.getByText('Set on the channel')).toHaveCount(1);

  // It is not affected any more
  await page.goto(`/default/channels/catalogs/${code}`);
  await market.getByRole('button', { name: 'Edit market' }).click();
  await dialog.getByRole('textbox', { name: /^Currencies/ }).fill('DKK');
  await expect(affected).toHaveText('No channel changes on save.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const { code: shop } = (await (await page.request.get(`${api}/channels`)).json()).find(
    (channel: { label: string }) => channel.label === `Shop ${stamp}`
  );
  await expect(await page.request.delete(`${api}/channels/${shop}`)).toBeOK();
  await expect(await page.request.delete(`${api}/catalogs/${code}`)).toBeOK();
});

test('keeps links to the pages it replaced working', async ({ page }) => {
  await page.goto('/default/catalogs');
  await expect(page).toHaveURL(/\/default\/channels$/);
  await page.goto('/default/live-deliveries/gone');
  await expect(page).toHaveURL(/\/default\/deliveries$/);
  await page.goto('/default/channels?channel=web&release=gone');
  await expect(page).toHaveURL(/\/default\/channels\/web\?tab=targets$/);
  await expect(page.getByRole('region', { name: 'Releases', exact: true })).toBeVisible();
});

test('shows a paused channel and resumes it', async ({ page, browser }) => {
  const stamp = Date.now();
  const base = '/api/workspaces/default';
  const code = `pause_${stamp}`;
  const label = `Paused shop ${stamp}`;
  await page.goto('/');
  const send = async (path: string, data: unknown = {}) => {
    const response = await page.request.post(path, { data });
    await expect(response).toBeOK();
    return response.json();
  };
  await send(`${base}/channels`, { code, label, locale_codes: ['en'] });
  const targets = `${base}/channels/${code}/deliveries`;
  const target = { method: 'file', locale: 'en', follows: 'live' };
  const { id } = await send(targets, { ...target, name: 'Shop feed' });
  await page.goto(`/default/channels/${code}?tab=targets`);
  const main = page.getByRole('main');
  const runs = page.getByRole('region', { name: 'Recent deliveries' });
  await expect(runs.getByText('No deliveries yet.')).toBeVisible();
  const releases = page.getByRole('region', { name: 'Releases', exact: true });
  await expect(releases.getByText('No release has included this channel yet.')).toBeVisible();

  // Paused through the API only
  await expect(main.getByRole('button', { name: /^(Pause|Resume) deliveries$/ })).toHaveCount(0);
  await send(`${base}/channels/${code}/pause`);
  await page.reload();
  const note = main.getByRole('status').filter({ hasText: 'Paused since' });
  await expect(note).toContainText(/Paused since .+ by .+/);
  await expect(note).toContainText('Nothing is waiting to be sent.');
  expect((await page.request.post(`${targets}/${id}/run`, { data: {} })).status()).toBe(409);

  await page.goto('/default/channels');
  const card = page.getByRole('article').filter({ hasText: label });
  await expect(card.getByText(/^Paused .+ by /)).toBeVisible();

  // Someone who may only look sees the pause, and nothing to change it with
  const username = `channel-viewer-${stamp}`;
  const password = 'orange-kettle-42';
  const user = await send('/api/users', { username, display_name: 'Channel viewer', password });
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
  await viewer.goto(`/default/channels/${code}?tab=targets`);
  await expect(viewer.getByText(/^Paused since/)).toBeVisible();
  await expect(viewer.getByRole('region', { name: 'Recent deliveries' })).toBeVisible();
  await expect(viewer.getByRole('button', { name: 'Resume deliveries' })).toHaveCount(0);
  // They can be told of what happens in it, which is all their menu has
  const openMenu = () => viewer.getByRole('button', { name: `More for ${label}` }).click();
  const watch = viewer.getByRole('menuitemcheckbox', { name: 'Watch channel' });
  await openMenu();
  await expect(viewer.getByRole('menuitem')).toHaveCount(0);
  await expect(watch).toHaveAccessibleName(/rejected records/);
  await watch.click();
  await expect(watch).toBeChecked();
  await viewer.reload();
  await openMenu();
  await expect(watch).toBeChecked();
  await context.close();

  await card.getByRole('link', { name: label }).click();
  await main.getByRole('button', { name: 'Resume deliveries' }).click();
  await expect(main.getByText(/^Paused since/)).toHaveCount(0);
  // Each target is delivered to from its own page
  await expect(main.getByRole('button', { name: 'Deliver now' })).toHaveCount(0);
  await send(`${targets}/${id}/run`);
  await main.getByRole('tab', { name: /^Delivery targets/ }).click();
  const row = runs.getByRole('row').filter({ hasText: 'Shop feed' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Live data');
});

test('lists the issues of a channel, from its rejected count to where they are fixed', async ({
  page
}) => {
  await page.goto('/');
  const reason = `Image under 800 px ${Date.now()}`;
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  const href = (await page.getByRole('link', { name: 'Trail Backpack 30L' }).getAttribute('href'))!;
  const entityId = href.split('?')[0]!.split('/').at(-1)!;
  await expect(
    await page.request.post('/api/workspaces/default/channels/web/rejections', {
      data: { rejections: [{ entity_id: entityId, reason }] }
    })
  ).toBeOK();
  await evaluateReadiness();

  await page.goto('/default/channels');
  const card = page.getByRole('article').filter({ hasText: 'Web shop' });
  await card.getByRole('link', { name: /^Show \d+ rejected records?$/ }).click();
  await expect(page).toHaveURL(/\/channels\/web\?issue=rejected/);
  const report = page.getByRole('region', { name: 'Validation report' });
  await expect(report).toBeInViewport();
  const row = report.getByRole('row').filter({ hasText: reason });
  // Listed once however many records have it, and from there record by record
  await expect(row.getByRole('link')).toHaveCount(0);
  await row.getByRole('button', { name: /^Show records/ }).click();
  await expect(page).toHaveURL(/view=records/);
  await expect(row.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    report.getByRole('button', { name: 'Export' }).click()
  ]);
  expect(download.suggestedFilename()).toMatch(/^validation-web-.+\.csv$/);
  expect(await readFile((await download.path())!, 'utf8')).toContain(reason);

  // About no field, so it is fixed in the settings of the channel, which are here
  await row.getByRole('button', { name: 'Channel setup' }).click();
  await expect(page).toHaveURL(/tab=products/);
  await expect(page.getByRole('region', { name: 'Fields and values' })).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();

  await report.getByRole('tab', { name: /^Warnings/ }).click();
  await expect(page).toHaveURL(/severity=warning/);
  await expect(report.getByText('No issues match what is chosen.')).toBeVisible();
  await report.getByRole('tab', { name: /^All/ }).click();
  await row.getByRole('button', { name: 'Dismiss' }).click();
  await expect(row).toHaveCount(0);

  await report.getByRole('combobox', { name: 'Kind of issue' }).click();
  await page.getByRole('option', { name: 'All kinds' }).click();
  await expect(page).not.toHaveURL(/issue=/);
  await expect(report.getByRole('row').nth(1)).toBeVisible();
  await report
    .getByRole('link', { name: /^(Edit value|Open assets|Open categories)$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/default\/catalog\/.+\/.+/);
});

test('narrows a channel to the records that match conditions', async ({ page }) => {
  const label = `Narrow ${Date.now()}`;
  await page.goto('/default/channels');
  const retail = page.getByRole('region', { name: 'Retail' });
  await retail.getByRole('button', { name: 'New channel in Retail' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(label);
  await dialog.getByRole('button', { name: 'Create channel' }).click();
  const products = page.getByRole('region', { name: 'Products', exact: true });
  await expect(products).toContainText('Everything in the catalog');
  await products.getByRole('button', { name: /^Edit/ }).click();
  const save = dialog.getByRole('button', { name: 'Save' });
  await dialog.getByRole('radio', { name: /^Only records that match/ }).click();
  await pickOption(dialog.getByLabel('Record type'), 'Product');
  const row = await addCondition(dialog, 'Contains text (at least 3 characters)');
  // Saved without it, the channel would send more than was meant
  await expect(save).toBeDisabled();
  await row.getByRole('textbox').fill('Trail Backpack');
  await expect(dialog.getByText(/^\d+ of \d+ records in Retail match$/)).toBeVisible();
  await save.click();
  await expect(dialog).toBeHidden();

  await page.goto('/default/channels');
  const card = retail.getByRole('article').filter({ hasText: label });
  await card.getByRole('button', { name: 'Narrowed' }).hover();
  await expect(page.getByText(/Narrowed to: .*Trail Backpack/)).toBeVisible();
  await card.getByRole('link', { name: label }).click();
  await page.getByRole('tab', { name: 'Products and content' }).click();
  await expect(page).toHaveURL(/\?tab=products$/);
  await expect(products).toContainText(/Narrowed to: .*Trail Backpack/);

  // A product that does not match says so on its Readiness tab
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  const links = page.getByRole('main').getByRole('table').getByRole('link');
  await links.filter({ hasNotText: 'Trail Backpack' }).first().click();
  await page.getByRole('link', { name: /^Readiness/ }).click();
  await page.getByRole('button', { name: new RegExp(label) }).click();
  await expect(page.getByText(`${label} · not sent`)).toBeVisible();
});

test('tells where a missing value is required, and opens it', async ({ page }) => {
  await page.goto('/');
  await evaluateReadiness();
  await page.goto('/default/channels/web?issue=required&view=records');
  const report = page.getByRole('region', { name: 'Validation report' });
  await report
    .getByRole('link', { name: /^Required for Web shop by (the family )?\w+$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/default\/entity-types\/[^/]+/);

  // The page of the channel lists all that it requires
  await page.goto('/default/channels/web?tab=products');
  const required = page.getByRole('region', { name: 'Required attributes' });
  const rows = required.locator('dl > div');
  await expect(rows.filter({ hasText: 'Short description' })).toContainText('All families');
  await expect(rows.filter({ hasText: 'Material' })).toContainText('Product family');
  await required.getByRole('link', { name: 'Apparel', exact: true }).click();
  await expect(page).toHaveURL(/\/entity-types\/[^/]+\/families\/[^/]+$/);
});

test('leads back from a page under a channel to the tab it was on', async ({ page }) => {
  await page.goto('/');
  const name = `Trail ${Date.now()}`;
  const targets = '/api/workspaces/default/channels/web/deliveries';
  const created = await page.request.post(targets, {
    data: { name, method: 'file', locale: 'en', follows: 'live' }
  });
  await expect(created).toBeOK();
  const { id } = await created.json();
  const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
  const steps = trail.getByRole('listitem');

  // Opened from elsewhere, the way back is to the targets
  await page.goto(`/default/channels/web/targets/${id}`);
  await expect(steps).toHaveText(['Catalogs & channels', 'Retail', 'Web shop', name]);
  await expect(trail.locator('[aria-current]')).toHaveText([name]);
  await trail.getByRole('link', { name: 'Web shop' }).click();
  await expect(page).toHaveURL(/\/channels\/web\?tab=targets$/);
  await expect(steps).toHaveText(['Catalogs & channels', 'Retail', 'Web shop']);
  await expect(trail.locator('[aria-current]')).toHaveText(['Web shop']);

  // From another tab it is to that one, with what was chosen there
  await page.goto('/default/channels/web?issue=required&severity=blocking');
  await expect(page.getByRole('region', { name: 'Validation report' })).toBeVisible();
  await page.goto('/default/deliveries');
  await page.getByRole('link', { name, exact: true }).click();
  await trail.getByRole('link', { name: 'Web shop' }).click();
  await expect(page).toHaveURL(/\/channels\/web\?(?=.*issue=required)(?=.*severity=blocking)/);
  await page.getByRole('tab', { name: 'Products and content' }).click();
  // A target is made over the list it is added to
  await page.goto(`/default/channels/web/targets/new`);
  const creation = page.getByRole('dialog', { name: 'New delivery target' });
  await creation.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/channels\/web\?tab=targets$/);
  await trail.getByRole('link', { name: 'Retail' }).click();
  await expect(steps).toHaveText(['Catalogs & channels', 'Retail']);

  // The list of releases keeps the channel it is limited to
  await page.goto('/default/releases?channel=web');
  await expect(page.getByRole('heading', { level: 1, name: 'Releases' })).toBeVisible();
  await page.goto('/default/releases/new');
  await trail.getByRole('link', { name: 'Releases' }).click();
  await expect(page).toHaveURL(/\/releases\?channel=web$/);
  await expect(await page.request.delete(`${targets}/${id}`)).toBeOK();
});

test('sets up a channel block by block after it is created', async ({ page }) => {
  const label = `Blocks ${Date.now()}`;
  const block = (name: string) => page.getByRole('region', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const save = async () => {
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
  };
  await page.goto('/default/channels');
  await page.getByRole('button', { name: 'New channel in Global' }).click();
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(label);
  await expect(dialog.getByRole('button', { name: 'Add field' })).toHaveCount(0);
  await dialog.getByRole('checkbox', { name: 'English' }).check();
  await dialog.getByRole('button', { name: 'Create channel' }).click();
  await expect(page.getByRole('heading', { name: label, level: 1 })).toBeVisible();

  const mappings = block('Fields and values');
  await expect(mappings).toContainText('No mappings');
  const add = dialog.getByRole('button', { name: 'Add field' });
  await mappings.getByRole('button', { name: 'Add field' }).click();
  await expect(add).toBeDisabled();
  await pickOption(dialog.getByRole('combobox', { name: 'Attribute' }), 'name · Name');
  const preview = dialog.getByRole('table', { name: /^Preview/ });
  await expect(preview.getByRole('row')).toHaveCount(4);
  await dialog.getByRole('textbox', { name: 'Field name in the channel' }).fill('title');
  await add.click();
  await expect(dialog).toBeHidden();
  await mappings.getByRole('button', { name: 'Add field' }).click();
  await dialog.getByRole('radio', { name: /^A template/ }).check();
  const field = dialog.getByRole('textbox', { name: 'Field name in the channel' });
  await field.fill('title');
  await dialog.getByRole('textbox', { name: 'Template', exact: true }).fill('New: {name}');
  // A name that a mapping has already
  await expect(dialog.getByRole('alert')).toContainText('used more than once');
  await field.fill('headline');
  const template = dialog.getByRole('textbox', { name: 'Template', exact: true });
  await dialog.getByRole('button', { name: 'Insert name' }).click();
  await expect(template).toHaveValue('New: {name}{name}');
  await template.fill('New: {name}');
  await expect(preview).toContainText('New: ');
  await dialog.getByRole('textbox', { name: /^Maximum length/ }).fill('5');
  await expect(dialog).toContainText('3 of 3 examples are too long');
  await dialog.getByRole('textbox', { name: /^Maximum length/ }).fill('');
  await add.click();
  await expect(dialog).toBeHidden();
  await expect(mappings.getByRole('row', { name: /^title Attribute Name/ })).toBeVisible();
  await expect(
    mappings.getByRole('row', { name: /^headline Template New: {name} / })
  ).toBeVisible();

  await mappings.getByRole('button', { name: 'Actions for headline' }).click();
  await page.getByRole('menuitem', { name: /^Edit/ }).click();
  await field.fill('slogan');
  await save();
  await expect(mappings.getByRole('row', { name: /^slogan Template New: {name} / })).toBeVisible();
  await mappings.getByRole('button', { name: 'Actions for slogan' }).click();
  await page.getByRole('menuitem', { name: /^Remove/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await expect(mappings.getByRole('row', { name: /^slogan/ })).toHaveCount(0);

  const products = block('Products');
  await products.getByRole('button', { name: /^Edit/ }).click();
  await pickOption(dialog.getByRole('combobox', { name: 'Level sent' }), 'Variants, level 2');
  await dialog.getByRole('button', { name: 'Add category tree' }).click();
  await dialog.getByRole('checkbox', { name: 'Requires a category' }).check();
  await save();
  await expect(products).toContainText('Variants, level 2');
  await expect(products.getByText('Yes', { exact: true })).toBeVisible();
  // Each dialog leaves what the others set alone
  await expect(mappings.getByRole('row', { name: /^title Attribute Name/ })).toBeVisible();

  const images = block('Images and files');
  await expect(images).toContainText('The original files');
  await images.getByRole('button', { name: /^Edit/ }).click();
  await dialog.getByRole('button', { name: 'Add rendition' }).click();
  await save();
  await expect(images).toContainText('rendition: WebP, at most 2000 × 2000 px');

  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: /^Rename/ }).click();
  await dialog.getByRole('textbox', { name: 'Name' }).fill(`${label} renamed`);
  await save();
  await expect(page.getByRole('heading', { name: `${label} renamed`, level: 1 })).toBeVisible();

  const code = new URL(page.url()).pathname.split('/').pop();
  await expect(await page.request.delete(`/api/workspaces/default/channels/${code}`)).toBeOK();
});

test('has the columns of a target follow the fields of its channel', async ({ page }) => {
  const code = `columns_${Date.now()}`;
  const api = '/api/workspaces/default/channels';
  const created = await page.request.post(api, {
    data: {
      code,
      label: code,
      locale_codes: ['en'],
      templates: [{ target_field: 'headline', template: 'New: {name}', locale_templates: {} }]
    }
  });
  await expect(created).toBeOK();
  const column = { name: 'Title', source: { type: 'field', field: 'headline' } };
  const added = await page.request.post(`${api}/${code}/deliveries`, {
    data: {
      name: 'Price list',
      method: 'file',
      format: 'csv',
      locale: 'en',
      follows: 'releases',
      output_template: [column]
    }
  });
  await expect(added).toBeOK();

  await page.goto(`/default/channels/${code}?tab=products`);
  const fields = page.getByRole('region', { name: 'Fields and values', exact: true });
  await expect(fields).toContainText('Delivery targets pick their columns from these');
  await fields.getByRole('button', { name: 'Actions for headline' }).click();
  await page.getByRole('menuitem', { name: /^Edit/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'Field name in the channel' }).fill('slogan');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('tab', { name: /^Delivery targets/ }).click();
  await page
    .getByRole('region', { name: 'Delivery targets' })
    .getByRole('link', { name: 'Price list', exact: true })
    .click();
  const source = page.getByRole('combobox', { name: 'Channel field for Title' });
  await expect(source).toContainText('slogan');
  await expect(source).toHaveAccessibleDescription('Made from New: {name}');
  await page.goto(`/default/channels/${code}?tab=products`);

  await fields.getByRole('button', { name: 'Actions for slogan' }).click();
  await page.getByRole('menuitem', { name: /^Remove/ }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.getByRole('row', { name: 'Price list Title' })).toBeVisible();
  await confirm.getByRole('button', { name: 'Remove' }).click();
  await expect(confirm).toBeHidden();

  await page.getByRole('tab', { name: /^Delivery targets/ }).click();
  await page
    .getByRole('region', { name: 'Delivery targets' })
    .getByRole('link', { name: 'Price list', exact: true })
    .click();
  await expect(source).toHaveAttribute('aria-invalid', 'true');
  await expect(source).toHaveAccessibleDescription(/no longer has the field slogan/);
  await expect(page.getByRole('alert')).toContainText('1 column is broken.');

  await expect(await page.request.delete(`${api}/${code}`)).toBeOK();
});

test('suggests every attribute of a feed for its columns', async ({ page }) => {
  const code = `feed_${Date.now()}`;
  const api = '/api/workspaces/default/channels';
  await expect(
    await page.request.post(api, { data: { code, label: code, locale_codes: ['en'] } })
  ).toBeOK();
  const added = await page.request.post(`${api}/${code}/deliveries`, {
    data: {
      name: 'Shopping',
      method: 'file',
      format: 'google_xml',
      locale: 'en',
      follows: 'releases',
      output_template: [{ name: 'id', source: { type: 'entity_id' } }]
    }
  });
  await expect(added).toBeOK();
  await page.goto(`/default/channels/${code}?tab=targets`);
  await page.getByRole('main').getByRole('link', { name: 'Shopping', exact: true }).click();

  // What is always shown keeps its name and its place in the file
  const file = fileForm(page);
  await expect(file.getByRole('row', { name: /^\S* ?id Required/ })).toBeVisible();
  await expect(file.getByRole('button', { name: 'Remove id' })).toHaveCount(0);
  await expect(file.getByRole('tab', { name: 'Manual' })).toHaveCount(0);

  await file.getByRole('button', { name: 'Add column' }).click();
  const name = file.getByRole('combobox', { name: /^Name of column/ });
  await expect(name).toHaveValue('');
  await name.click();
  await expect(page.getByRole('option', { name: 'brand', exact: true })).toBeVisible();
  expect(await page.getByRole('option').count()).toBeGreaterThan(50);
  await name.fill('sale');
  await expect(page.getByRole('option')).toHaveText(['sale_price', 'sale_price_effective_date']);
  await page.getByRole('option', { name: 'sale_price', exact: true }).click();
  await expect(name).toHaveValue('sale_price');
  // Other names are taken too, such as those of nested attributes
  await name.fill('shipping.price');
  await expect(page.getByRole('option')).toHaveCount(0);
  await expect(name).toHaveValue('shipping.price');

  await expect(await page.request.delete(`${api}/${code}`)).toBeOK();
});

test('makes a column of a target from several fields of its channel', async ({ page }) => {
  const code = `templated_${Date.now()}`;
  const api = '/api/workspaces/default/channels';
  const template = (target_field: string, text: string) => ({
    target_field,
    template: text,
    locale_templates: {}
  });
  await expect(
    await page.request.post(api, {
      data: {
        code,
        label: code,
        locale_codes: ['en'],
        templates: [template('Item name', '{name}'), template('slogan', 'New')]
      }
    })
  ).toBeOK();
  const added = await page.request.post(`${api}/${code}/deliveries`, {
    data: { name: 'Shopping', method: 'file', format: 'google_xml', locale: 'en', follows: 'live' }
  });
  await expect(added).toBeOK();
  const { id } = (await added.json()) as { id: string };
  const target = `/default/channels/${code}/targets/${id}`;
  await page.goto(target);

  const file = fileForm(page);
  const title = file.getByRole('combobox', { name: 'Channel field for title' });
  await expect(file.getByText('6 required attributes have no source.')).toBeVisible();
  await pickOption(title, 'Template');
  const dialog = page.getByRole('dialog', { name: 'Template for title' });
  const text = dialog.getByRole('textbox', { name: 'Template', exact: true });
  const apply = dialog.getByRole('button', { name: 'Apply' });
  await expect(apply).toBeDisabled();
  await text.fill('{slogan');
  await expect(dialog.getByRole('alert')).toHaveText('A { is not closed (at character 1)');
  await text.fill('{nope}');
  await expect(dialog.getByRole('alert')).toHaveText('The channel has no field nope');
  await text.fill('{slogan}: ');
  await pickOption(dialog.getByRole('combobox', { name: 'Other field…' }), 'material');
  await expect(text).toHaveValue('{slogan}: {material}');
  await text.fill('{slogan}: ');
  await dialog.getByRole('button', { name: 'Insert "Item name"' }).click();
  await expect(text).toHaveValue('{slogan}: {"Item name"}');
  await expect(dialog.getByRole('table', { name: 'Preview in English' })).toContainText('New: ');
  await dialog.getByRole('textbox', { name: /^Maximum length/ }).fill('100');
  await apply.click();
  await expect(dialog).toBeHidden();
  await expect(title).toContainText('Template');
  await expect(file).toContainText('{slogan}: {"Item name"}');
  await expect(file.getByText('5 required attributes have no source.')).toBeVisible();

  // The text of the column can have a rule of its own
  await file.getByRole('button', { name: 'Add rule' }).click();
  await pickOption(file.getByRole('combobox', { name: 'Exported field of rule 1' }), 'title');
  const row = file
    .getByRole('row')
    .filter({ has: page.getByRole('combobox', { name: 'Channel field for title' }) });
  await expect(row.getByRole('cell').nth(3)).toHaveText('Required');
  await saveFile(page);

  const saved = async () => {
    const targets = (await (await page.request.get(`${api}/${code}/deliveries`)).json()) as {
      id: string;
      output_template: { name: string; source: unknown }[];
      validation_rules: unknown[];
    }[];
    return targets.find(one => one.id === id)!;
  };
  const source = (read: string) => ({
    type: 'template',
    template: read,
    limit: { max: 100, unit: 'characters' }
  });
  expect((await saved()).output_template).toContainEqual({
    name: 'title',
    source: source('{slogan}: {"Item name"}')
  });
  expect((await saved()).validation_rules).toMatchObject([
    { field: 'title', of: 'column', required: true }
  ]);

  // A copy has the same template and rule
  await page.goto(`/default/channels/${code}/targets/new?copy=${id}`);
  const copy = page.getByRole('dialog').getByRole('form');
  await copy.getByRole('textbox', { name: 'Name', exact: true }).fill('Another shop');
  await copy.getByRole('button', { name: 'Continue' }).click();
  await copy.getByRole('radio', { name: /^By hand/ }).check();
  await copy.getByRole('button', { name: 'Continue' }).click();
  await copy.getByRole('button', { name: 'Create target' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Another shop' })).toBeVisible();
  await expect(file).toContainText('{slogan}: {"Item name"}');
  await expect(file.getByRole('combobox', { name: 'Exported field of rule 1' })).toContainText(
    'title'
  );

  // A renamed field is followed, and a removed one is told about
  await expect(
    await page.request.patch(`${api}/${code}`, {
      data: { templates: [template('Item name', '{name}'), template('tagline', 'New')] }
    })
  ).toBeOK();
  await page.goto(`/default/channels/${code}?tab=products`);
  const fields = page.getByRole('region', { name: 'Fields and values', exact: true });
  await fields.getByRole('button', { name: 'Actions for Item name' }).click();
  await page.getByRole('menuitem', { name: /^Edit/ }).click();
  const editing = page.getByRole('dialog');
  await editing.getByRole('textbox', { name: 'Field name in the channel' }).fill('item');
  await editing.getByRole('button', { name: 'Save' }).click();
  await expect(editing).toBeHidden();
  await fields.getByRole('button', { name: 'Actions for item' }).click();
  await page.getByRole('menuitem', { name: /^Remove/ }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.getByRole('row', { name: 'Shopping title' })).toBeVisible();
  await confirm.getByRole('button', { name: 'Remove' }).click();
  await expect(confirm).toBeHidden();
  await page.goto(target);
  await expect(file).toContainText('{item}');
  await expect(title).toHaveAttribute('aria-invalid', 'true');
  await expect(title).toHaveAccessibleDescription(
    /no longer has .*item.*, which the template reads/
  );

  await expect(await page.request.delete(`${api}/${code}`)).toBeOK();
});

test('shows what a feed requires before and after its target is made', async ({ page }) => {
  const code = `required_${Date.now()}`;
  const api = '/api/workspaces/default/channels';
  await expect(
    await page.request.post(api, {
      data: {
        code,
        label: code,
        locale_codes: ['en'],
        templates: [
          { target_field: 'title', template: '{name}', locale_templates: {} },
          { target_field: 'slogan', template: 'New: {name}', locale_templates: {} }
        ]
      }
    })
  ).toBeOK();
  const missing = ['description', 'link', 'image_link', 'availability', 'price'];
  await createTarget(page, 'Shopping', {
    channel: code,
    updates: /^By hand/,
    destination: form =>
      pickOption(form.getByRole('combobox', { name: 'Format' }), 'Google Shopping (XML)'),
    review: async form => {
      // Said where updates are chosen, before the target is made
      await form.getByRole('button', { name: 'Back' }).click();
      await expect(form.getByRole('radio', { name: /^Automatic/ })).toBeDisabled();
      await expect(form.getByText('Automatic updates can be turned on once')).toContainText(
        'price'
      );
      await form.getByRole('button', { name: 'Continue' }).click();
      await expect(form.getByText('5 required attributes have no source.')).toBeVisible();
      await expect(form.getByRole('status').getByRole('listitem')).toHaveText(missing);
    }
  });

  const file = fileForm(page);
  await expect(file.getByText('5 required attributes have no source.')).toBeVisible();
  await expect(file).not.toContainText('Every field of the channel is sent');
  await expect(file.getByRole('combobox', { name: 'Channel field for title' })).toContainText(
    'Automatic: title'
  );
  await expect(file.getByRole('combobox', { name: 'Channel field for id' })).toContainText(
    'Automatic: Record id'
  );
  // Nothing is changed by looking at it
  await expect(page.getByText('Unsaved changes.')).toHaveCount(0);

  const description = file.getByRole('combobox', { name: 'Channel field for description' });
  await expect(description).toHaveAccessibleDescription('No source');
  await pickOption(description, 'slogan');
  await expect(file.getByText('4 required attributes have no source.')).toBeVisible();
  await saveFile(page);
  await page.reload();
  await expect(file.getByText('4 required attributes have no source.')).toBeVisible();
  await expect(description).toContainText('slogan');

  // Held until each has a source, with the way to where they are chosen
  const deliver = page.getByRole('button', { name: 'Deliver now' });
  await expect(deliver).toBeDisabled();
  await expect(deliver).toHaveAccessibleDescription(/link, image_link, availability,? and price/);
  await page.getByRole('button', { name: 'Go to the file layout' }).click();
  await expect(page.getByRole('heading', { name: 'File layout' })).toBeFocused();
  await pickSources(page, Object.fromEntries(missing.slice(1).map(name => [name, 'slogan'])));
  await saveFile(page);
  await expect(deliver).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Go to the file layout' })).toHaveCount(0);

  await expect(await page.request.delete(`${api}/${code}`)).toBeOK();
});
