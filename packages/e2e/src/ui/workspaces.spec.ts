import { expect, test } from '@playwright/test';
import { adminUsername, devSwitcherKey } from '../support/env';

test('opens the workspace in the URL and keeps it in links', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/default$/);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Attributes' })
    .click();
  await expect(page).toHaveURL(/\/default\/attributes$/);
});

test('sends an unknown workspace to the list of workspaces', async ({ page }) => {
  await page.goto('/no-such-workspace/attributes');
  await expect(page).toHaveURL(/\/workspaces$/);
  await expect(page.getByRole('heading', { name: 'Choose a workspace' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Switch user (dev)' })).toBeVisible();
});

test('switches back from a user with no workspace access', async ({ page }) => {
  const username = `no-workspaces-${Date.now()}`;
  const displayName = 'No workspace access';
  const user = await page.request.post('/api/users', {
    data: { username, display_name: displayName, password: 'no-workspace-password' }
  });
  await expect(user).toBeOK();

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
  await page.getByRole('button', { name: 'Switch user (dev)' }).click();
  await switcher.getByRole('combobox', { name: 'User' }).click();
  await page.getByRole('option', { name: `(${adminUsername})` }).click();
  await switcher.getByRole('button', { name: 'Switch user', exact: true }).click();
  await expect(page).toHaveURL(/\/default$/);
  await expect(page.getByText('Admin', { exact: true })).toBeVisible();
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
