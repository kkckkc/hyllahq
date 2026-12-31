import type { Locator } from '@playwright/test';

/** Chooses an option of a dropdown by what it says. */
export const pickOption = async (dropdown: Locator, option: string) => {
  await dropdown.click();
  await dropdown.page().getByRole('option', { name: option, exact: true }).click();
};
