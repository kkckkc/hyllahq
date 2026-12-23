import { expect, test } from '@playwright/test';

const base = '/api/workspaces/default';
const password = 'orange-kettle-42';

test('discusses a value from the record page and the inbox', async ({ page, browser }) => {
  const username = `commenter-${Date.now()}`;
  const displayName = `Commenter ${Date.now()}`;
  const user = await page.request.post('/api/users', {
    data: { username, display_name: displayName, password }
  });
  await expect(user).toBeOK();
  const { id: userId } = (await user.json()) as { id: string };
  await expect(
    await page.request.put(`${base}/members/${userId}`, { data: { roles: ['viewer'] } })
  ).toBeOK();
  const types = (await (await page.request.get(`${base}/entity-types`)).json()) as {
    id: string;
    code: string;
  }[];
  const typeId = types.find(type => type.code === 'product')!.id;
  const created = await page.request.post(`${base}/entities`, {
    data: { entity_type_id: typeId }
  });
  await expect(created).toBeOK();
  const { id } = (await created.json()) as { id: string };

  await page.goto(`/default/catalog/${typeId}/${id}`);
  await page.getByRole('button', { name: /^Comment: Brand\./ }).click();
  const panel = page.getByRole('region', { name: 'Comments' });
  const field = panel.getByRole('combobox', { name: /^New comment on Brand/ });
  await field.pressSequentially('Is this the right brand? @Commen');
  await panel.getByRole('option', { name: displayName }).click();
  await panel.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(panel.getByRole('article')).toContainText('Is this the right brand?');
  await page.getByRole('link', { name: 'Content' }).click();
  await expect(page.getByRole('button', { name: /^Comment: Brand\. 1 comment/ })).toBeVisible();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const other = await context.newPage();
  await other.goto('/login');
  await other.getByLabel('Username or email').fill(username);
  await other.getByLabel('Password', { exact: true }).fill(password);
  await other.getByRole('button', { name: 'Sign in' }).click();
  await expect(other).toHaveURL(/\/default$/);

  await other.goto('/default/inbox');
  await other.getByRole('button', { name: /e2e-admin mentioned you on/ }).click();
  const details = other.getByRole('region', { name: 'Details' });
  await expect(details).toContainText('Is this the right brand?');
  await details.getByRole('combobox', { name: 'Reply' }).fill('Yes, it is.');
  await details.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(details).toContainText('Yes, it is.');
  await details.getByRole('button', { name: 'Resolve' }).click();
  await expect(details.getByRole('button', { name: 'Reopen' })).toBeVisible();

  await details.getByRole('link', { name: 'Open in editor' }).click();
  await expect(other).toHaveURL(/comments=/);
  await expect(other.getByRole('region', { name: 'Comments' })).toContainText('Yes, it is.');
  await context.close();
});

test('starts a thread on a variant and a field from the composer, and lists it with the model', async ({
  page
}) => {
  const stamp = Date.now();
  const send = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}/${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as { id: string; default_family_id: string };
  };
  const group = await send('attribute-groups', { code: `cmt_${stamp}`, label: `Cmt ${stamp}` });
  const attribute = async (code: string) =>
    (
      await send('attributes', {
        code: `cmt_${code}_${stamp}`,
        label: `Cmt ${code}`,
        type: 'text',
        config: {},
        group_ids: [group.id]
      })
    ).id;
  const colour = await attribute('colour');
  await attribute('note');
  const type = await send('entity-types', {
    code: `cmt_item_${stamp}`,
    label: 'Cmt item',
    base_group_ids: [group.id]
  });
  const definition = await send(`families/${type.default_family_id}/variant-definitions`, {
    code: `cmt_colour_${stamp}`,
    label: 'Colour',
    levels: [{ axes: [colour], attributes: [] }]
  });
  const root = await send('entities', {
    entity_type_id: type.id,
    variant_definition_id: definition.id
  });
  await send('entities', {
    entity_type_id: type.id,
    parent_id: root.id,
    axis_values: { [colour]: 'Red' }
  });

  await page.goto(`/default/catalog/${type.id}/${root.id}?tab=comments`);
  const panel = page.getByRole('region', { name: 'Comments' });
  await panel.getByRole('button', { name: 'Variant', exact: true }).click();
  await panel.getByRole('combobox', { name: /^New comment on/ }).fill('Is red right?');
  await panel.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(panel.getByRole('article')).toContainText('Is red right?');
  await expect(panel.getByRole('article')).toContainText('Variant');
  await expect(
    panel.getByRole('group', { name: 'On' }).getByRole('button', { name: /^Variant 1/ })
  ).toBeVisible();
});
