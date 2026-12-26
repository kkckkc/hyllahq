import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

const post = async (page: Page, path: string, data: unknown) => {
  const response = await page.request.post(`${base}/${path}`, { data });
  await expect(response).toBeOK();
  return (await response.json()) as { id: string };
};

test('orders the attribute groups of an entity type with buttons in the attributes table', async ({
  page
}) => {
  const unique = Date.now();
  const names = ['Alpha', 'Beta', 'Gamma'].map(name => `${name} ${unique}`);
  const groups: string[] = [];
  for (const [index, label] of names.entries()) {
    const group = await post(page, 'attribute-groups', { code: `order_${index}_${unique}`, label });
    groups.push(group.id);
    await post(page, 'attributes', {
      code: `order_${index}_${unique}`,
      label: `Field ${index}`,
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
  }
  const [alpha, beta, gamma] = names as [string, string, string];
  const type = await post(page, 'entity-types', {
    code: `order_${unique}`,
    label: 'Ordered item',
    base_group_ids: groups
  });
  const record = await post(page, 'entities', { entity_type_id: type.id });

  const rows = page.getByRole('row').filter({ has: page.getByRole('button', { name: /^Move / }) });
  const openType = async () => {
    await page.goto(`/default/entity-types/${type.id}`);
    await page.getByRole('tab', { name: 'Attributes' }).click();
  };
  const save = async () => {
    const saved = page.waitForResponse(response =>
      response.url().endsWith('/entity-types/save-draft')
    );
    await page.getByRole('button', { name: 'Save entity type' }).click();
    expect((await saved).ok()).toBe(true);
  };
  const expectOnRecord = async (order: string[]) => {
    await page.goto(`/default/catalog/${type.id}/${record.id}`);
    const headings = page.getByRole('heading', { name: new RegExp(`${unique}$`) });
    await expect(headings).toHaveText(order);
  };

  await openType();
  await expect(rows).toContainText(names);
  const down = page.getByRole('button', { name: `Move ${alpha} down` });
  await down.click();
  await expect(rows).toContainText([beta, alpha, gamma]);
  await expect(down).toBeFocused();
  // At the end the button cannot be used, and focus goes to the other one
  await page.keyboard.press('Enter');
  await expect(rows).toContainText([beta, gamma, alpha]);
  await expect(page.getByRole('button', { name: `Move ${alpha} up` })).toBeFocused();
  await save();
  await expectOnRecord([beta, gamma, alpha]);

  await openType();
  await expect(rows).toContainText([beta, gamma, alpha]);
  await page.getByRole('button', { name: `Move ${alpha} up` }).click();
  await expect(rows).toContainText([beta, alpha, gamma]);
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(rows).toContainText([beta, gamma, alpha]);
  await page.getByRole('button', { name: `Move ${gamma} up` }).click();
  await expect(rows).toContainText([gamma, beta, alpha]);
  await save();
  await expectOnRecord([gamma, beta, alpha]);
});
