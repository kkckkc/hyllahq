import { expect, test } from '@playwright/test';

test('folds the pages of an entry out and remembers it after a reload', async ({ page }) => {
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Main' });
  const fold = menu.getByRole('button', { name: 'Pages in Model' });
  const relationTypes = menu.getByRole('link', { name: 'Relation types' });

  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(relationTypes).toHaveCount(0);

  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(relationTypes).toBeVisible();

  await page.reload();
  await expect(relationTypes).toBeVisible();

  await fold.click();
  await expect(relationTypes).toHaveCount(0);
});

test('opens the first page of an entry and keeps its pages in view', async ({ page }) => {
  await page.goto('/');
  const menu = page.getByRole('navigation', { name: 'Main' });

  await menu.getByRole('link', { name: 'Model', exact: true }).click();
  await expect(page).toHaveURL(/\/default\/attributes$/);
  await expect(menu.getByRole('link', { name: 'Attributes', exact: true })).toHaveAttribute(
    'data-status',
    'active'
  );

  await menu.getByRole('link', { name: 'Relation types' }).click();
  await expect(page).toHaveURL(/\/default\/relation-types$/);
  await expect(menu.getByRole('link', { name: 'Relation types' })).toHaveAttribute(
    'data-status',
    'active'
  );
  await expect(menu.getByRole('button', { name: 'Pages in Model' })).toBeDisabled();
});

test('shows the pages of the entry of a page opened by its address', async ({ page }) => {
  await page.goto('/default/relation-types');
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(menu.getByRole('link', { name: 'Relation types' })).toHaveAttribute(
    'data-status',
    'active'
  );
  await expect(menu.getByRole('link', { name: 'Attributes', exact: true })).toBeVisible();
});

test('keeps the inbox marked on a page that it opens', async ({ page }) => {
  await page.goto('/default/conflicts?status=rejected');
  const menu = page.getByRole('navigation', { name: 'Main' });
  await expect(page).toHaveURL(/\/default\/conflicts\?status=rejected$/);
  await expect(menu.getByRole('link', { name: /^Inbox/ })).toHaveAttribute('data-current', 'true');
  await expect(menu.getByRole('link', { name: /^Conflicts/ })).toHaveCount(0);
});
