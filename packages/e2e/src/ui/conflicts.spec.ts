import { expect, test } from '@playwright/test';

// No job server runs here, so the only conflicts are those of the demo data: the review flow from an
// import to a decision is covered by the job server's transfer tests. This decides none of them.
test('opens the conflicts to review, with a way back to the inbox', async ({ page }) => {
  await page.goto('/default/conflicts');

  await expect(page.getByRole('heading', { name: 'Conflicts', level: 1 })).toBeVisible();
  const conflicts = page.getByRole('table', { name: 'Conflicts' });
  await expect(conflicts.getByRole('row', { name: /VAT rate/ })).toHaveCount(2);
  await expect(conflicts.getByRole('row', { name: /Launch date/ })).toHaveCount(1);

  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'Kept by hand' }).click();
  await expect(page).toHaveURL(/status=rejected/);
  await expect(page.getByText('No conflicts match.')).toBeVisible();

  await page.getByRole('link', { name: /Inbox$/ }).click();
  await expect(page).toHaveURL(/\/default\/inbox$/);
});
