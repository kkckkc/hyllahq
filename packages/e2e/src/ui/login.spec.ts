import { expect, test } from '@playwright/test';
import { adminPassword, adminUsername } from '../support/env';

const signIn = async (page: import('@playwright/test').Page, password: string) => {
  await page.goto('/login');
  await page.getByLabel('Username or email').fill(adminUsername);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
};

test('rejects a wrong password', async ({ page }) => {
  await signIn(page, 'wrong-password');
  await expect(page).toHaveURL(/\/login/);
});

test('signs in and out', async ({ page }) => {
  await signIn(page, adminPassword);
  await expect(page).not.toHaveURL(/\/login/);
  await page.getByText('Admin', { exact: true }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
});
