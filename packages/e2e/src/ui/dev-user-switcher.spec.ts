import { DEV_USER_SWITCHER_KEY_HEADER } from '@hyllahq/api-types/devContract';
import { expect, test } from '@playwright/test';
import { devSwitcherKey } from '../support/env';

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
