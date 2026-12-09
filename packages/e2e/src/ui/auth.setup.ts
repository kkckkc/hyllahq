import { expect, test as setup } from '@playwright/test';
import { adminPassword, adminUsername, authFile } from '../support/env';

setup('log in as the admin', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username or email').fill(adminUsername);
  await page.getByLabel('Password', { exact: true }).fill(adminPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.context().storageState({ path: authFile });
});
