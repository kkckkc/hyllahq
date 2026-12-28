import { expect, test } from '@playwright/test';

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
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/default\/channels$/);
  await expect(catalog.getByRole('link', { name: 'Overview outlet' })).toHaveCount(0);

  await catalog.getByRole('button', { name: 'Delete catalog' }).click();
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(catalog).toHaveCount(0);
});

test('keeps links to the pages it replaced working', async ({ page }) => {
  await page.goto('/default/catalogs');
  await expect(page).toHaveURL(/\/default\/channels$/);
  await page.goto('/default/channels?channel=web&recurring=true');
  await expect(page).toHaveURL(/\/default\/channels\/web\?recurring=true$/);
  await expect(page.getByRole('dialog', { name: 'Releases for Web shop' })).toBeVisible();
});
