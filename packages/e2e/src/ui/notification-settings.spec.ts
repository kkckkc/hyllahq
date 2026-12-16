import { expect, test } from '@playwright/test';

test('chooses what to hear about from the inbox', async ({ page }) => {
  await page.goto('/default/inbox');
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.click();
  const details = page.getByRole('region', { name: 'Details' });
  await expect(details.getByRole('heading', { name: 'Notify me about' })).toBeVisible();

  // Email is only offered when the server can send it, so only the inbox is certain
  const replies = details.getByRole('checkbox', {
    name: 'Someone replies to a comment thread of mine · In app'
  });
  await expect(replies).toBeChecked();
  await replies.click();
  await expect(replies).not.toBeChecked();

  await page.reload();
  await settings.click();
  await expect(replies).not.toBeChecked();
  // Put back for the other tests
  await replies.click();
  await expect(replies).toBeChecked();
});
