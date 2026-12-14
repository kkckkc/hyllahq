import { expect, test } from '@playwright/test';

// No job server runs here, so no import raises a conflict: the review flow from an import to a
// decision is covered by the job server's transfer tests. This checks the page is reachable.
test('opens the conflicts to review from the inbox', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: /^Inbox/ })
    .click();
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: /^Conflicts/ })
    .click();
  await expect(page).toHaveURL(/\/default\/conflicts$/);

  await expect(page.getByRole('heading', { name: 'Conflicts', level: 1 })).toBeVisible();
  await expect(page.getByText('Nothing to review.')).toBeVisible();

  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Kept by hand' }).click();
  await expect(page).toHaveURL(/status=rejected/);
  await expect(page.getByText('No conflicts match.')).toBeVisible();
});
