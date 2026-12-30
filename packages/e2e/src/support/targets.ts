import { expect, type Locator, type Page } from '@playwright/test';

export const openTargets = async (page: Page, channel = 'web') => {
  await page.goto(`/default/channels/${channel}`);
  await page.getByRole('tab', { name: /^Delivery targets/ }).click();
};

/** Opens the page of a target from the list of its channel. */
export const openTarget = async (page: Page, name: string, channel = 'web') => {
  await openTargets(page, channel);
  await page.getByRole('main').getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
};

/** Makes a target step by step, and ends on its page. */
export const createTarget = async (
  page: Page,
  name: string,
  {
    updates,
    destination,
    review
  }: {
    /** Which way it is updated; left out when there is only one for the format */
    updates: RegExp;
    destination?: (form: Locator) => Promise<void>;
    review?: (form: Locator) => Promise<void>;
  }
) => {
  await openTargets(page);
  await page.getByRole('button', { name: 'Add target' }).click();
  const form = page.getByRole('form', { name: 'New delivery target' });
  await form.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await destination?.(form);
  await form.getByRole('button', { name: 'Continue' }).click();
  await form.getByRole('radio', { name: updates }).check();
  await form.getByRole('button', { name: 'Continue' }).click();
  await expect(form.getByRole('heading', { name: 'Review' })).toBeFocused();
  await review?.(form);
  await form.getByRole('button', { name: 'Create target' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
};

/** Saves the form of a target, and waits until it is. */
export const saveTarget = async (page: Page) => {
  const saved = page.waitForResponse(
    response => response.request().method() === 'PATCH' && response.url().includes('/deliveries/')
  );
  await page.getByRole('form', { name: 'Settings' }).getByRole('button', { name: 'Save' }).click();
  expect((await saved).ok()).toBe(true);
};
