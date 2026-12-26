import { expect, test } from '@playwright/test';

const base = '/api/workspaces/default';

test('orders the attributes of a group with buttons', async ({ page }) => {
  const unique = Date.now();
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(`${base}/${path}`, { data });
    await expect(response).toBeOK();
    return (await response.json()) as { id: string };
  };
  const group = await post('attribute-groups', { code: `sorted_${unique}`, label: 'Sorted group' });
  for (const label of ['Alpha', 'Beta', 'Gamma']) {
    await post('attributes', {
      code: `${label.toLowerCase()}_${unique}`,
      label,
      type: 'text',
      config: {},
      group_ids: [group.id]
    });
  }

  const rows = page.getByRole('row').filter({ hasText: String(unique) });
  const button = (label: string, direction: 'up' | 'down') =>
    page.getByRole('button', { name: `Move ${label} ${direction}` });
  await page.goto(`/default/attributes/${group.id}`);
  await expect(rows).toContainText(['Alpha', 'Beta', 'Gamma']);
  await expect(button('Alpha', 'up')).toBeDisabled();
  await expect(button('Gamma', 'down')).toBeDisabled();

  await button('Alpha', 'down').click();
  await expect(rows).toContainText(['Beta', 'Alpha', 'Gamma']);
  await expect(button('Alpha', 'down')).toBeFocused();
  // At the end the button cannot be used, and focus goes to the other one
  await page.keyboard.press('Enter');
  await expect(rows).toContainText(['Beta', 'Gamma', 'Alpha']);
  await expect(button('Alpha', 'up')).toBeFocused();
  const savedOrder = async () => {
    const response = await page.request.get(`${base}/attributes`);
    const attributes = (await response.json()) as { label: string; group_ids: string[] }[];
    return attributes.filter(a => a.group_ids.includes(group.id)).map(a => a.label);
  };
  await expect.poll(savedOrder).toEqual(['Beta', 'Gamma', 'Alpha']);

  await page.reload();
  await expect(rows).toContainText(['Beta', 'Gamma', 'Alpha']);

  // Part of a group has no order of its own
  await page.getByRole('textbox', { name: 'Filter attributes' }).fill('a');
  await expect(button('Alpha', 'up')).toHaveCount(0);
});
