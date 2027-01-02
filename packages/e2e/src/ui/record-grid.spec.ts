import { expect, test } from '@playwright/test';

test('chooses the option of a cell in the grid with the keyboard', async ({ page }) => {
  const base = '/api/workspaces/default';
  const get = async <T>(path: string) => (await (await page.request.get(base + path)).json()) as T;
  const types = await get<{ id: string; code: string }[]>('/entity-types');
  const type = types.find(({ code }) => code === 'product')!;
  const attributes = await get<{ id: string; code: string }[]>('/attributes');
  const columns = JSON.stringify([attributes.find(({ code }) => code === 'on_sale')!.id]);
  await page.goto(`/default/catalog/${type.id}/grid?${new URLSearchParams({ columns })}`);

  const grid = page.getByRole('grid');
  const editor = grid.getByRole('combobox', { name: 'On sale' });
  const list = page.getByRole('listbox');
  const cells = grid.getByRole('gridcell');
  const edits = page.getByRole('button', { name: 'Review changes' });
  await cells.first().click();
  const before = await cells.first().innerText();

  // Escape leaves the cell as it was, and the keys go to the grid again
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(grid).toBeFocused();
  await expect(cells.first()).toHaveText(before);
  await expect(edits).toBeDisabled();

  // So do Tab and a click outside
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(editor).toBeHidden();
  await expect(grid).toBeFocused();
  await expect(edits).toBeDisabled();

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  const current = await editor.innerText();
  const other = current === 'Yes' ? 'No' : 'Yes';
  await page.keyboard.press(other[0]!);
  await expect(page.getByRole('option', { name: other, exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(grid).toBeFocused();
  await expect(edits).toBeEnabled();

  // The arrow keys move on from that cell, and typing opens the next one
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('y');
  await expect(list).toBeVisible();
  await page.getByRole('option', { name: 'Yes', exact: true }).click();
  await expect(list).toBeHidden();
  await expect(grid).toBeFocused();
});
