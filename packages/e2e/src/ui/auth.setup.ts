import { expect, test as setup } from '@playwright/test';
import { adminPassword, adminUsername, authFile } from '../support/env';

setup('log in as the admin', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Username or email').fill(adminUsername);
  await page.getByLabel('Password', { exact: true }).fill(adminPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // Signing in opens the workspace, which is then remembered as the last one used
  await expect(page).toHaveURL(/\/default$/);
  await page.context().storageState({ path: authFile });
});
