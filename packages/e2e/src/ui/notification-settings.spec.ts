import { expect, test } from '@playwright/test';

test('chooses what to hear about from the account page', async ({ page }) => {
  await page.goto('/default/account');
  const settings = page.getByRole('region', { name: 'Notify me about' });
  await expect(settings).toBeVisible();

  // Email is only offered when the server can send it, so only the inbox is certain
  const replies = settings.getByRole('checkbox', {
    name: 'Someone replies to a comment thread of mine · In app'
  });
  await expect(replies).toBeChecked();
  await replies.click();
  await expect(replies).not.toBeChecked();

  await page.reload();
  await expect(replies).not.toBeChecked();
  // Put back for the other tests
  await replies.click();
  await expect(replies).toBeChecked();
});
