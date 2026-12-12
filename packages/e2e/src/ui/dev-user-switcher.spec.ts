import { DEV_USER_SWITCHER_KEY_HEADER } from '@hyllahq/api-types/devContract';
import { expect, test } from '@playwright/test';
import { adminPassword, adminUsername, devSwitcherKey } from '../support/env';

test('unlocks and switches users through the Vite proxy', async ({ page }) => {
  const username = 'dev-switch-target';
  const created = await page.request.post('/api/users', {
    data: { username, password: 'target-password-123' }
  });
  expect(created.status()).toBe(201);

  const listed = await page.request.get('/api/dev/users', {
    headers: {
      [DEV_USER_SWITCHER_KEY_HEADER]: devSwitcherKey,
      'x-forwarded-for': '192.0.2.27'
    }
  });
  expect(listed.ok()).toBe(true);

  await page.goto('/default');
  const openSwitcher = async () => {
    await page.getByText('Admin', { exact: true }).click();
    await page.getByRole('menuitem', { name: 'Switch user (dev)' }).click();
  };
  await openSwitcher();
  const dialog = page.getByRole('dialog', { name: 'Switch user (dev)' });
  await dialog.getByLabel('Developer key').fill('b'.repeat(64));
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await expect(dialog.getByRole('alert')).toContainText('valid developer key');
  await dialog.getByLabel('Developer key').fill(devSwitcherKey);
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await expect(dialog.getByRole('combobox', { name: 'User' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await openSwitcher();
  await dialog.getByRole('combobox', { name: 'User' }).click();
  await page.getByRole('option', { name: new RegExp(username) }).click();
  const switched = page.waitForResponse(response =>
    response.url().endsWith('/api/dev/switch-user')
  );
  await dialog.getByRole('button', { name: 'Switch user', exact: true }).click();
  expect((await switched).ok()).toBe(true);

  const me = await page.request.get('/api/auth/me');
  expect(await me.json()).toMatchObject({ username });
});

test('keeps the selected user when another tab is already refreshing', async ({
  page,
  context
}) => {
  // Give this test a refresh token family of its own since it rotates the token.
  await expect(
    await page.request.post('/api/auth/login', {
      data: { username: adminUsername, password: adminPassword }
    })
  ).toBeOK();
  const username = 'dev-switch-refresh-target';
  const displayName = 'Refresh switch target';
  await expect(
    await page.request.post('/api/users', {
      data: { username, display_name: displayName, password: 'target-password-123' }
    })
  ).toBeOK();

  await page.goto('/default');
  await page.getByText('Admin', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Switch user (dev)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Switch user (dev)' });
  await dialog.getByLabel('Developer key').fill(devSwitcherKey);
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await dialog.getByRole('combobox', { name: 'User' }).click();
  await page.getByRole('option', { name: `${displayName} (${username})` }).click();

  const refreshingTab = await context.newPage();
  await context.clearCookies({ name: 'hq_access_token' });
  const finishRefresh = Promise.withResolvers<void>();
  await refreshingTab.route(
    '**/api/auth/refresh',
    async route => {
      await finishRefresh.promise;
      await route.continue();
    },
    { times: 1 }
  );

  try {
    await Promise.all([
      refreshingTab.waitForRequest('**/api/auth/refresh'),
      refreshingTab.goto('/default')
    ]);
    await dialog.getByRole('button', { name: 'Switch user', exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const { pending } = await navigator.locks.query();
          return pending?.some(lock => lock.name === 'hyllahq-refresh');
        })
      )
      .toBe(true);

    const refreshed = refreshingTab.waitForResponse('**/api/auth/refresh');
    finishRefresh.resolve();
    expect((await refreshed).ok()).toBe(true);
  } finally {
    finishRefresh.resolve();
  }

  await expect(page.getByText(`Signed in as ${displayName}`)).toBeVisible();
  await expect(refreshingTab.getByText(`Signed in as ${displayName}`)).toBeVisible();
  const me = await page.request.get('/api/auth/me');
  await expect(me).toBeOK();
  expect(await me.json()).toMatchObject({ username });
});
