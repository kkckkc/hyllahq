import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { addCondition } from '../support/conditions';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createReadinessEvaluator } from '../../../server/src/domain/readiness/readinessEvaluator';
import { e2eEnv } from '../support/env';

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
  const scope = page.getByRole('region', { name: 'Scope' });
  await expect(scope.getByText('Retail')).toBeVisible();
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
  await creation.getByRole('button', { name: 'Create' }).click();

  const catalog = page.getByRole('region', { name: 'Overview market' });
  await catalog.getByRole('button', { name: 'Add channel to Overview market' }).click();
  await expect(creation.getByRole('combobox', { name: 'Catalog' })).toHaveValue('overview_market');
  await creation.getByRole('textbox', { name: 'Name', exact: true }).fill('Overview outlet');
  await creation.getByRole('button', { name: 'Create' }).click();
  await expect(creation).toBeHidden();

  await catalog.getByRole('link', { name: 'Overview outlet' }).click();
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/default\/channels$/);
  await expect(catalog.getByRole('link', { name: 'Overview outlet' })).toHaveCount(0);

  await catalog.getByRole('link', { name: 'Overview market' }).click();
  await expect(page).toHaveURL(/\/default\/channels\/catalogs\/overview_market$/);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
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
    .getByRole('region', { name: 'Ready for Retail' })
    .getByRole('link', { name: /incomplete$/ })
    .first();
  const count = Number((await link.innerText()).match(/(\d+) incomplete$/)?.[1]);
  expect(count).toBeGreaterThan(0);
  const response = page.waitForResponse(
    one => one.url().includes('/entities/search') && one.url().includes('completeness')
  );
  await link.click();
  expect((await (await response).json()).total).toBe(count);
  await page.goBack();

  const outlet = `Catalog outlet ${stamp}`;
  await channels.getByRole('button', { name: 'Add channel to Retail' }).click();
  const creation = page.getByRole('dialog');
  await expect(creation.getByRole('combobox', { name: 'Catalog' })).toHaveValue('retail');
  await creation.getByRole('textbox', { name: 'Name', exact: true }).fill(outlet);
  await creation.getByRole('button', { name: 'Create' }).click();
  await expect(channels.getByRole('link', { name: outlet })).toBeVisible();
  await channels.getByRole('link', { name: outlet }).click();
  await page.getByRole('button', { name: /^More for / }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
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
  await expect(viewer.getByRole('region', { name: 'Ready for Retail' })).toBeVisible();
  await expect(
    viewer.getByRole('main').getByRole('button', { name: /^(Edit|Delete|\+ Add channel)/ })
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
  const affected = dialog.getByRole('region', { name: 'Channels that change on save' });

  await market.getByRole('button', { name: 'Edit market' }).click();
  await dialog.getByRole('combobox', { name: 'Country' }).selectOption({ label: 'Sweden' });
  await dialog.getByRole('checkbox', { name: 'English' }).check();
  await dialog.getByRole('textbox', { name: /^Currencies/ }).fill('SEK');
  await dialog.getByRole('combobox', { name: 'Size system' }).selectOption('EU');
  await expect(affected).toHaveText('No channel changes on save.');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(market.getByText('Sweden')).toBeVisible();

  // Also without a channel, the overview shows it
  await page.goto('/default/channels');
  const section = page.getByRole('region', { name, exact: true });
  await expect(section.getByText('Sweden')).toBeVisible();
  await expect(section.getByText('SEK')).toBeVisible();

  await section.getByRole('button', { name: `Add channel to ${name}` }).click();
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(`Shop ${stamp}`);
  await expect(
    dialog.getByRole('radiogroup', { name: 'Locales' }).getByRole('radio', { name: /^From the/ })
  ).toBeChecked();
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();

  await page.goto(`/default/channels/catalogs/${code}`);
  await market.getByRole('button', { name: 'Edit market' }).click();
  await dialog.getByRole('checkbox', { name: 'English' }).uncheck();
  await dialog.getByRole('textbox', { name: /^Currencies/ }).fill('EUR, SEK');
  await expect(affected).toContainText(
    `Shop ${stamp}: removes English; currencies change from SEK to EUR, SEK`
  );
  await dialog.getByRole('checkbox', { name: 'English' }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  await page
    .getByRole('region', { name: 'Channels', exact: true })
    .getByRole('link', { name: `Shop ${stamp}` })
    .click();
  await page.getByRole('tab', { name: 'Products and content' }).click();
  const scope = page.getByRole('region', { name: 'Scope' });
  await expect(scope.getByText('EUR, SEK')).toBeVisible();
  await expect(scope.getByText('From the catalog')).toHaveCount(2);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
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
  await expect(watch).toHaveAccessibleDescription(/rejected records/);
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
  await expect(row.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    report.getByRole('button', { name: 'Export' }).click()
  ]);
  expect(download.suggestedFilename()).toMatch(/^validation-web-.+\.csv$/);
  expect(await readFile((await download.path())!, 'utf8')).toContain(reason);

  // About no field, so it is fixed in the settings of the channel, which are here
  await row.getByRole('button', { name: 'Channel setup' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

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
  await retail.getByRole('button', { name: 'Add channel to Retail' }).click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: /^(Create|Save)$/ });
  await dialog.getByRole('textbox', { name: 'Name', exact: true }).fill(label);
  await dialog.getByRole('radio', { name: /^Only records that match/ }).click();
  await dialog.getByLabel('Record type').selectOption({ label: 'Product' });
  const row = await addCondition(dialog, 'Contains text (at least 3 characters)');
  // Saved without it, the channel would send more than was meant
  await expect(save).toBeDisabled();
  await row.getByRole('textbox').fill('Trail Backpack');
  await expect(dialog.getByText(/^\d+ of \d+ records in Retail match$/)).toBeVisible();
  await save.click();
  await expect(dialog).toBeHidden();

  const card = retail.getByRole('article').filter({ hasText: label });
  await expect(card).toContainText(/Narrowed to: .*Trail Backpack/);
  await card.getByRole('link', { name: label }).click();
  await page.getByRole('tab', { name: 'Products and content' }).click();
  await expect(page).toHaveURL(/\?tab=products$/);
  await expect(page.getByRole('region', { name: 'Scope' })).toContainText(
    /Narrowed to: .*Trail Backpack/
  );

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
  await page.goto('/default/channels/web?issue=required');
  const report = page.getByRole('region', { name: 'Validation report' });
  await report
    .getByRole('link', { name: /^Required for Web shop by (the family )?\w+$/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/default\/entity-types\/[^/]+/);

  // The page of the channel lists all that it requires
  await page.goto('/default/channels/web?tab=products');
  const required = page.getByRole('region', { name: 'Required attributes' });
  const items = required.getByRole('listitem');
  await expect(items.filter({ hasText: 'Short description' })).toHaveCount(1);
  await expect(items.filter({ hasText: 'Material' })).toContainText('Product, family Apparel');
  await items.getByRole('link', { name: 'Product, family Apparel' }).click();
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
  await page.goto(`/default/channels/web/targets/new`);
  await expect(steps.last()).toHaveText('New delivery target');
  await trail.getByRole('link', { name: 'Web shop' }).click();
  await expect(page).toHaveURL(/[?&]tab=products/);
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
