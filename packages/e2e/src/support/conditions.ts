import { expect, type Locator } from '@playwright/test';
import { pickOption } from './dropdown';

/** Adds a condition to the editor, says what it is about, and gives its row. */
export const addCondition = async (within: Locator, field: string) => {
  await within.getByRole('button', { name: 'Add condition' }).click();
  const row = within.getByRole('group', { name: /^Condition \d+/ }).last();
  await expect(row).toHaveAccessibleName(/^Condition \d+$/);
  await expect(row.getByLabel('Field')).toBeFocused();
  await pickOption(row.getByLabel('Field'), field);
  await expect(row).toHaveAccessibleName(new RegExp(`: ${field.replace(/[()]/g, '.')}$`));
  return row;
};
