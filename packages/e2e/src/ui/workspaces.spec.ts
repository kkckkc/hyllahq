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

  await expect(page).toHaveURL(new RegExp(`/${id}$`));
  await expect(
    page.getByRole('button', { name: `Switch workspace, current: ${name}` })
  ).toBeVisible();

  await page.getByRole('button', { name: /Switch workspace/ }).click();
  await page.getByRole('menuitemradio', { name: /Default/ }).click();
  await expect(page).toHaveURL(/\/default$/);
});
