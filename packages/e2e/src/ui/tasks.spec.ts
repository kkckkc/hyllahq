import { expect, test } from '@playwright/test';

test('assigns catalog work and shows the assignee’s progress to the creator', async ({
  page,
  browser
}) => {
  const base = '/api/workspaces/default';
  const username = `task-editor-${Date.now()}`;
  const password = 'orange-kettle-42';
  const created = await page.request.post('/api/users', {
    data: { username, display_name: username, password }
  });
  await expect(created).toBeOK();
  const { id } = (await created.json()) as { id: string };
  await expect(
    await page.request.put(`${base}/members/${id}`, { data: { roles: ['editor'] } })
  ).toBeOK();

  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  const product = 'Trail Backpack 30L';
  await page.getByRole('checkbox', { name: `Select ${product}`, exact: true }).click();
  await page.getByRole('button', { name: 'Assign task' }).click();
  const dialog = page.getByRole('dialog', { name: 'Assign task' });
  const title = 'Review backpack descriptions';
  await dialog.getByLabel('Task title').fill(title);
  await dialog.getByLabel('Instructions (optional)').fill('Check the short description.');
  await dialog.getByRole('combobox', { name: 'Assignee' }).fill(username);
  await page.getByRole('option', { name: username }).click();
  await dialog.getByRole('button', { name: 'Assign task' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('0 of 1 done')).toBeVisible();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const assignee = await context.newPage();
    await assignee.goto('/login');
    await assignee.getByLabel('Username or email').fill(username);
    await assignee.getByLabel('Password', { exact: true }).fill(password);
    await assignee.getByRole('button', { name: 'Sign in' }).click();
    await expect(assignee).toHaveURL(/\/default$/);
    await assignee.goto('/default/tasks');
    await assignee.getByRole('link', { name: title }).click();
    await expect(assignee.getByText('Check the short description.')).toBeVisible();
    await assignee
      .getByRole('row', { name: new RegExp(product) })
      .getByRole('button', { name: 'Mark done' })
      .click();
    await expect(assignee.getByText('1 of 1 done')).toBeVisible();

    await page.reload();
    await expect(page.getByText('1 of 1 done')).toBeVisible();
    await expect(page.getByText('Completed', { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});
