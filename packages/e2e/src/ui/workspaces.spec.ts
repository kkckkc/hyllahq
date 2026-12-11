import { expect, test } from '@playwright/test';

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
