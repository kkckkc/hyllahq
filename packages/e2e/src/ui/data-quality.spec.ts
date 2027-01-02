import { expect, test } from '@playwright/test';

test('switches between required values and content score, and keeps it in the address', async ({
  page
}) => {
  await page.goto('/default/data-quality');
  const menu = page.getByRole('navigation', { name: 'Main' });
  for (const name of ['Overview', 'Suspicious values', 'Translations']) {
    await expect(menu.getByRole('link', { name, exact: true })).toBeVisible();
  }
  const score = page.getByRole('tab', { name: 'Content score' });
  await expect(page.getByRole('tab', { name: 'Required values' })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await page.screenshot({ path: test.info().outputPath('required.png') });

  await score.click();
  await expect(page).toHaveURL(/view=score/);
  await page.reload();
  await expect(score).toHaveAttribute('aria-selected', 'true');
  await page.screenshot({ path: test.info().outputPath('score.png') });

  await page.getByRole('link', { name: 'Edit criteria' }).click();
  await expect(page.getByRole('heading', { name: 'Quality criteria' })).toBeVisible();
});

test('keeps the dictionary under Settings', async ({ page }) => {
  await page.goto('/default/settings');
  await expect(page).toHaveURL(/\/default\/settings\/setup$/);
  const languageAndText = page.getByRole('list', { name: 'Language & text' });
  await expect(languageAndText.getByRole('link')).toHaveText(['Languages', 'Glossary', 'Spelling']);
  await page.screenshot({ path: test.info().outputPath('settings-menu.png') });
  await page.getByRole('link', { name: 'Spelling', exact: true }).click();
  await page.getByRole('textbox', { name: 'Word' }).fill('Hyllatest');
  await page.getByRole('button', { name: 'Add word' }).click();
  const remove = page.getByRole('button', { name: 'Remove Hyllatest' });
  await expect(remove).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('spelling.png') });
  await remove.click();
  await expect(remove).toHaveCount(0);
});
