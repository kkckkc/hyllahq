import { expect, test } from '@playwright/test';

test('shows the app in the language, time zone and formats a user chooses', async ({ page }) => {
  await page.goto('/default/account');
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();

  const choose = async (field: string, option: string | RegExp) => {
    await page.getByRole('combobox', { name: field }).click();
    await page.getByRole('option', { name: option }).click();
  };

  await choose('Interface language', 'Svenska');
  await choose('Number and date format', /^12\s480,5 · 2026-12-10$/);
  await page.getByRole('combobox', { name: 'Time zone' }).fill('Stockholm');
  await page.getByRole('option', { name: 'Europe/Stockholm' }).click();
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page.getByRole('heading', { name: 'Konto' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'sv');
  await expect(page.getByRole('link', { name: 'Start' })).toBeVisible();

  // Kept for the next visit, and put back for the other tests
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Tidszon' })).toHaveValue('Europe/Stockholm');
  await choose('Gränssnittets språk', 'English');
  await choose('Tal- och datumformat', /^12,480\.5 · 10 Dec 2026$/);
  await page.getByRole('combobox', { name: 'Tidszon' }).fill('UTC');
  await page.getByRole('option', { name: 'UTC', exact: true }).click();
  await page.getByRole('button', { name: 'Spara' }).click();
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();
});
