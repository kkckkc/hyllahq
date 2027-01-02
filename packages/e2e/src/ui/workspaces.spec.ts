import { expect, test } from '@playwright/test';
import { adminUsername, devSwitcherKey } from '../support/env';

test('opens the workspace in the URL and keeps it in links', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/default$/);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Model', exact: true })
    .click();
  await expect(page).toHaveURL(/\/default\/attributes$/);
});

test('sends an unknown workspace to the list of workspaces', async ({ page }) => {
  await page.goto('/no-such-workspace/attributes');
  await expect(page).toHaveURL(/\/workspaces$/);
  await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch user (dev)' })).toBeVisible();
});

test('switches back from a user with no workspace access in both tabs', async ({
  page,
  context
}) => {
  const username = `no-workspaces-${Date.now()}`;
  const displayName = 'No workspace access';
  const user = await page.request.post('/api/users', {
    data: { username, display_name: displayName, password: 'orange-kettle-42' }
  });
  await expect(user).toBeOK();

  const otherTab = await context.newPage();
  await otherTab.goto('/default');
  await expect(otherTab.getByText('Admin', { exact: true })).toBeVisible();

  await page.goto('/default');
  await page.getByText('Admin', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Switch user (dev)' }).click();
  const switcher = page.getByRole('dialog', { name: 'Switch user (dev)' });
  await switcher.getByLabel('Developer key').fill(devSwitcherKey);
  await switcher.getByRole('button', { name: 'Unlock' }).click();
  await switcher.getByRole('combobox', { name: 'User' }).click();
  await page.getByRole('option', { name: `${displayName} (${username})` }).click();
  await switcher.getByRole('button', { name: 'Switch user', exact: true }).click();

  await expect(page).toHaveURL(/\/workspaces$/);
  await expect(page.getByText(`Signed in as ${displayName}`)).toBeVisible();
  await expect(
    page.getByText("You don't have access to any workspace yet.", { exact: false })
  ).toBeVisible();
  await expect(otherTab).toHaveURL(/\/workspaces$/);
  await expect(otherTab.getByText(`Signed in as ${displayName}`)).toBeVisible();
  await expect(otherTab.getByRole('link', { name: /Default/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Switch user (dev)' }).click();
  await switcher.getByLabel('Developer key').fill(devSwitcherKey);
  await switcher.getByRole('button', { name: 'Unlock' }).click();
  await switcher.getByRole('combobox', { name: 'User' }).click();
  await page.getByRole('option', { name: `(${adminUsername})` }).click();
  await switcher.getByRole('button', { name: 'Switch user', exact: true }).click();
  await expect(page).toHaveURL(/\/default$/);
  await expect(page.getByText('Admin', { exact: true })).toBeVisible();
  await expect(otherTab).toHaveURL(/\/workspaces$/);
  await expect(otherTab.getByText(`Signed in as ${adminUsername}`)).toBeVisible();
  await expect(otherTab.getByRole('link', { name: /Default/ })).toBeVisible();
});

test('hides the previous user and actions in another tab while reloading', async ({
  page,
  context
}) => {
  const username = `viewer-${Date.now()}`;
  const displayName = 'Workspace Viewer';
  const user = await page.request.post('/api/users', {
    data: { username, display_name: displayName, password: 'orange-kettle-42' }
  });
  await expect(user).toBeOK();
  const { id } = (await user.json()) as { id: string };
  await expect(
    await page.request.put(`/api/workspaces/default/members/${id}`, { data: { roles: ['viewer'] } })
  ).toBeOK();

  const otherTab = await context.newPage();
  const membersPath = '/default/settings/members';
  await otherTab.goto(membersPath);
  const addMember = otherTab.getByRole('button', { name: 'Add member' });
  await expect(addMember).toBeVisible();
  await expect(otherTab.getByRole('cell', { name: new RegExp(username) })).toBeVisible();

  await page.goto('/workspaces');
  await page.getByRole('button', { name: 'Switch user (dev)' }).click();
  const switcher = page.getByRole('dialog', { name: 'Switch user (dev)' });
  await switcher.getByLabel('Developer key').fill(devSwitcherKey);
  await switcher.getByRole('button', { name: 'Unlock' }).click();
  await switcher.getByRole('combobox', { name: 'User' }).click();
  await page.getByRole('option', { name: `${displayName} (${username})` }).click();
  const submitSwitch = switcher.getByRole('button', { name: 'Switch user', exact: true });
  await page.route(
    '**/api/dev/switch-user',
    route =>
      route.fulfill({
        status: 403,
        json: {
          defined: false,
          code: 'FORBIDDEN',
          status: 403,
          message: 'User account is inactive'
        }
      }),
    { times: 1 }
  );
  await submitSwitch.click();
  await expect(switcher.getByRole('alert')).toHaveText('User account is inactive');
  await expect(page.getByText(`Signed in as ${adminUsername}`)).toBeVisible();
  await expect(otherTab).toHaveURL(new RegExp(`${membersPath}$`));
  await expect(addMember).toBeVisible();

  // Capture what the old document shows at the moment it starts to unload.
  await otherTab.evaluate(() => {
    window.addEventListener(
      'beforeunload',
      () => {
        const status = document.getElementById('root')?.textContent ?? '';
        sessionStorage.setItem('workspace-switch-status', status);
      },
      { once: true }
    );
  });
  const refreshUser = Promise.withResolvers<void>();
  await otherTab.route('**/api/auth/me', async route => {
    await refreshUser.promise;
    await route.continue();
  });
  try {
    await Promise.all([otherTab.waitForRequest('**/api/auth/me'), submitSwitch.click()]);
    expect(await otherTab.evaluate(() => sessionStorage.getItem('workspace-switch-status'))).toBe(
      'Switching user…'
    );
    await expect(addMember).toHaveCount(0);
  } finally {
    refreshUser.resolve();
  }

  await expect(page.getByText(displayName, { exact: true })).toBeVisible();
  await expect(otherTab).toHaveURL(/\/default$/);
  await expect(otherTab.getByText(displayName, { exact: true })).toBeVisible();
  await expect(otherTab.getByRole('cell', { name: new RegExp(username) })).toHaveCount(0);
});

test('hides the chooser user switcher when disabled', async ({ page }) => {
  await page.route('**/api/dev/config', route =>
    route.fulfill({ json: { userSwitcherEnabled: false } })
  );
  const config = page.waitForResponse('**/api/dev/config');
  await page.goto('/workspaces');
  await config;

  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch user (dev)' })).toHaveCount(0);
});

test('creates a workspace and switches between workspaces', async ({ page }) => {
  const name = `E2E ${Date.now()}`;
  const id = name.toLowerCase().replace(' ', '-');

  await page.goto('/default');
  await page.getByRole('button', { name: /Switch workspace/ }).click();
  await page.getByRole('menuitem', { name: 'Create workspace' }).click();
  await page.getByLabel('Name').fill(name);
  await expect(page.getByLabel('Identifier')).toHaveValue(id);
  await page.getByRole('button', { name: 'Create workspace' }).click();

  await expect(page).toHaveURL(new RegExp(`/${id}/settings/setup$`));
  await page.getByRole('button', { name: 'Finish later' }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  await expect(
    page.getByRole('button', { name: `Switch workspace, current: ${name}` })
  ).toBeVisible();

  await page.getByRole('button', { name: /Switch workspace/ }).click();
  await page.getByRole('menuitemradio', { name: /Default/ }).click();
  await expect(page).toHaveURL(/\/default$/);
});

test('configures a workspace and resumes skipped setup steps', async ({ page }) => {
  const id = `setup-${Date.now()}`;
  await page.goto('/workspaces/new');
  await page.getByLabel('Name').fill(id);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  const setupPath = `/${id}/settings/setup`;
  await expect(page.getByRole('heading', { name: 'Languages', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add base language' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code (for example sv-SE)', { exact: false }).fill('en');
  await dialog.getByLabel('Name').fill('English');
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Add language', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code (for example sv-SE)', { exact: false }).fill('sv-SE');
  await dialog.getByLabel('Name').fill('Swedish');
  await expect(dialog.getByLabel('Fallback, tried when this locale has no value')).toHaveText(
    'English (en)'
  );
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ERP import', exact: true })).toBeVisible();

  await page.getByLabel('Sample file').setInputFiles({
    name: 'articles.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('SKU,Title,Colour,Note\nA-1,Runner,Red,first\nA-2,Walker,Blue,second')
  });
  await page.getByRole('button', { name: 'Suggest model' }).click();
  await expect(page.getByRole('heading', { name: 'Review the suggestion' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview changes' }).click();
  await page.getByRole('button', { name: 'Create model' }).click();
  await expect(page.getByText('The model was created.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open record import' })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Data model', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByRole('button', { name: 'New channel' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Webshop');
  await dialog.getByRole('checkbox', { name: 'English' }).check();
  await dialog.getByRole('button', { name: 'Create channel' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invitations', exact: true })).toBeVisible();
  await expect(
    page.getByText('Email is not set up on this server', { exact: false })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Setup summary' })).toBeVisible();
  await page.getByRole('button', { name: 'Open workspace' }).click();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Settings', exact: true })
    .click();
  await page.getByRole('link', { name: 'Workspace setup', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${setupPath}$`));
  await expect(page.getByRole('button', { name: 'Data model Skipped' })).toBeVisible();
  await page.getByRole('button', { name: 'Data model Skipped' }).click();
  await page.getByRole('button', { name: 'New entity type' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Spare part');
  await page.getByRole('button', { name: 'Create entity type', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Spare part' })).toBeVisible();
  await page.goto(setupPath);
  await page.getByRole('button', { name: 'Data model Skipped' }).click();
  await expect(page.getByRole('main').getByRole('link', { name: 'Spare part' })).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Data model Completed' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Data model Completed' })).toBeVisible();
  const response = await page.request.get(`/api/workspaces/${id}/setup`);
  expect(await response.json()).toEqual({
    locales: 'completed',
    erp_import: 'completed',
    data_model: 'completed',
    channels: 'completed',
    invitations: 'skipped'
  });
});

test('offers supported setup actions according to AI and email availability', async ({ page }) => {
  const id = `setup-services-${Date.now()}`;
  expect((await page.request.post('/api/workspaces', { data: { id, name: id } })).ok()).toBe(true);
  await page.route(`**/api/workspaces/${id}/ai/status`, route =>
    route.fulfill({ json: { providers: [] } })
  );
  await page.route('**/api/auth/config', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), email_enabled: true } });
  });
  await page.goto(`/${id}/settings/setup?step=erp_import`);
  await expect(page.getByRole('link', { name: 'Open the AI settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Suggest model', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Invitations Pending' }).click();
  await expect(page.getByRole('button', { name: 'Invite by email' })).toBeVisible();

  await page.route(`**/api/workspaces/${id}/invites`, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    await route.fulfill({
      status: 201,
      json: {
        id: 'test-invite',
        email: 'colleague@example.com',
        roles: ['viewer'],
        scoped_roles: [],
        status: 'pending',
        invited_by: 'Admin',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86400000).toISOString(),
        sent_at: null,
        send_failed: false
      }
    });
  });
  await page.getByRole('button', { name: 'Invite by email' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email').fill('colleague@example.com');
  const sent = page.waitForRequest(
    request =>
      request.method() === 'POST' && request.url().endsWith(`/api/workspaces/${id}/invites`)
  );
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    email: 'colleague@example.com',
    roles: ['viewer']
  });
  await expect(dialog).toHaveCount(0);
});

test('marks a workspace with an environment and an avatar colour', async ({ page }) => {
  const id = `marked-${Date.now()}`;
  await page.goto('/workspaces/new');
  await page.getByLabel('Name').fill(id);
  await page.getByRole('combobox', { name: 'Environment' }).click();
  await page.getByRole('option', { name: 'Staging' }).click();
  await page.getByRole('radio', { name: 'Teal' }).click();
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(new RegExp(`/${id}/settings/setup$`));

  await page.goto(`/${id}`);
  await expect(page.getByRole('button', { name: /Switch workspace/ })).toContainText('Staging');

  await page.goto(`/${id}/settings/appearance`);
  await page.getByRole('combobox', { name: 'Environment' }).click();
  await page.getByRole('option', { name: 'Production' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('The appearance of the workspace has been saved.')).toBeVisible();

  await page.goto('/workspaces');
  await expect(page.getByRole('link', { name: new RegExp(id) })).toContainText('Production');
});
