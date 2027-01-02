import { expect, type Locator, type Page } from '@playwright/test';
import { pickOption } from './dropdown';

export const openTargets = async (page: Page, channel = 'web') => {
  await page.goto(`/default/channels/${channel}`);
  await page.getByRole('tab', { name: /^Delivery targets/ }).click();
};

/** Opens the page of a target from the list of its channel. */
export const openTarget = async (page: Page, name: string, channel = 'web') => {
  await openTargets(page, channel);
  await page
    .getByRole('region', { name: 'Delivery targets' })
    .getByRole('link', { name, exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
};

/** Makes a target step by step, and ends on its page. */
export const createTarget = async (
  page: Page,
  name: string,
  {
    channel,
    updates,
    destination,
    review
  }: {
    channel?: string;
    /** Which way it is updated; left out when there is only one for the format */
    updates: RegExp;
    destination?: (form: Locator) => Promise<void>;
    review?: (form: Locator) => Promise<void>;
  }
) => {
  await openTargets(page, channel);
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

const saving = (page: Page) =>
  page.waitForResponse(
    response => response.request().method() === 'PATCH' && response.url().includes('/deliveries/')
  );

/** The form with what the file of a target holds, on its page. */
export const fileForm = (page: Page) => page.getByRole('form', { name: 'File and rules' });

/** Has attributes of the file layout take their values from fields of the channel. */
export const pickSources = async (page: Page, sources: Record<string, string>) => {
  for (const [name, field] of Object.entries(sources)) {
    const source = fileForm(page).getByRole('combobox', {
      name: `Channel field for ${name}`,
      exact: true
    });
    await pickOption(source, field);
    await expect(source).toContainText(field);
    // The list of one fades out, and would be taken for that of the next
    await expect(page.getByRole('listbox')).toHaveCount(0);
  }
};

/** Saves what the file of a target holds, and waits until it is. */
export const saveFile = async (page: Page) => {
  const saved = saving(page);
  const save = fileForm(page).getByRole('button', { name: 'Save changes' });
  await save.click();
  expect((await saved).ok()).toBe(true);
  await expect(save).toBeHidden();
};

/** Changes where a target is or how it is updated, in the dialog of that. */
export const editTarget = async (
  page: Page,
  part: 'Destination' | 'Updates',
  change: (dialog: Locator) => Promise<void>
) => {
  await page.getByRole('button', { name: `Edit: ${part}` }).click();
  const dialog = page.getByRole('dialog');
  await change(dialog);
  const saved = saving(page);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(dialog).toBeHidden();
};

/** Chooses something from the menu on the page of a target. */
export const chooseForTarget = async (page: Page, name: string, action: RegExp) => {
  await page
    .getByRole('main')
    .getByRole('button', { name: `More for ${name}` })
    .click();
  await page.getByRole('menuitem', { name: action }).click();
};

/** Adds the first field that the list offers, and gives the key it is saved under. */
export const addFirstField = async (dropdown: Locator, offered?: number) => {
  const page = dropdown.page();
  await dropdown.click();
  const options = page.getByRole('option');
  if (offered !== undefined) await expect(options).toHaveCount(offered);
  const label = await options.first().innerText();
  await options.first().click();
  // Added above the list, which is ready for another one
  await expect(page.getByRole('button', { name: `Remove ${label}`, exact: true })).toBeVisible();

  // A mapped attribute goes by its field, shown in brackets, and another one by its id
  const mapped = /\(([^()]+)\)$/.exec(label)?.[1];
  if (mapped !== undefined) return mapped;
  const response = await page.request.get('/api/workspaces/default/attributes');
  const attributes = (await response.json()) as { id: string; label: string }[];
  return attributes.find(attribute => attribute.label === label)?.id ?? label;
};
