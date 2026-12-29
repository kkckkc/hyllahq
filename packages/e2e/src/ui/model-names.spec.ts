import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

const speak = async (page: Page, ui_language: string, format_locale: string) => {
  const response = await page.request.patch('/api/auth/me/preferences', {
    data: { ui_language, format_locale }
  });
  expect(response.ok()).toBe(true);
};

test.describe('names of the data model by language', () => {
  // The other tests read English
  test.afterEach(({ page }) => speak(page, 'en', 'en-GB'));

  test('are entered together and shown in the language of the user', async ({ page }) => {
    const code = `gadget_${Date.now()}`;
    const created = await page.request.post(`${base}/entity-types`, {
      data: { code, label: 'Gadget' }
    });
    expect(created.ok()).toBe(true);
    const { id } = (await created.json()) as { id: string };
    const read = async () => {
      const response = await page.request.get(`${base}/entity-types/${id}`);
      return (await response.json()) as { label: string; labels: Record<string, string> };
    };

    await page.goto(`/default/entity-types/${id}`);
    const name = page.getByLabel('Name', { exact: true });
    const languages = page.getByRole('group', { name: 'Languages' });
    await expect(name).toHaveValue('Gadget');
    await name.fill('Gizmo');
    await languages.getByRole('button', { name: 'Missing in sv-SE' }).click();
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('');
    await expect(name).toHaveAttribute('placeholder', 'Gizmo');
    await name.fill('Pryl');
    await expect(languages.getByRole('button', { name: 'Has sv-SE, not saved' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(languages.getByRole('button', { name: 'Has en, not saved' })).toBeVisible();
    await page.getByRole('button', { name: 'Save entity type', exact: true }).click();
    await expect(languages.getByRole('button', { name: 'Has sv-SE', exact: true })).toBeVisible();
    expect(await read()).toMatchObject({
      label: 'Gizmo',
      labels: { en: 'Gizmo', 'sv-SE': 'Pryl' }
    });

    await speak(page, 'sv', 'sv-SE');
    await page.goto(`/default/entity-types/${id}`);
    await expect(page.getByRole('heading', { name: 'Pryl', level: 1 })).toBeVisible();

    // The field still opens on the model language, so saving in Swedish keeps the English name
    const namn = page.getByLabel('Namn', { exact: true });
    await expect(namn).toHaveValue('Gizmo');
    await page.getByRole('button', { name: 'Finns på sv-SE' }).click();
    await namn.fill('Manick');
    await page.getByRole('button', { name: 'Spara entitetstypen', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Manick', level: 1 })).toBeVisible();
    await expect
      .poll(read)
      .toMatchObject({ label: 'Gizmo', labels: { en: 'Gizmo', 'sv-SE': 'Manick' } });
  });

  test('can be entered in one view, also from within a dialog', async ({ page }) => {
    const code = `size_${Date.now()}`;
    const created = async () => {
      const response = await page.request.get(`${base}/attribute-groups`);
      const groups = (await response.json()) as { code: string; labels: Record<string, string> }[];
      return groups.find(group => group.code === code);
    };
    await page.goto('/default/attributes');
    await page.getByRole('button', { name: 'New attribute group' }).click();
    const form = page.getByRole('dialog', { name: 'New attribute group' });
    const all = page.getByRole('dialog', { name: 'Name in all languages' });
    await form.getByRole('button', { name: 'All languages' }).click();
    const english = all.getByLabel('English en');
    const swedish = all.getByLabel('Swedish (Sweden) sv-SE');

    // The name in the model language is required here too
    await swedish.fill('Storlekar');
    await all.getByRole('button', { name: 'Done' }).click();
    await expect(english).toBeFocused();
    await english.fill('Sizes');
    await expect(swedish).toHaveValue('Storlekar');
    await english.press('Enter');

    // Only the list of languages is done; the group is not created yet
    await expect(all).toHaveCount(0);
    await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Sizes');
    await expect(form.getByRole('button', { name: 'Has sv-SE, not saved' })).toBeVisible();

    // A refused list does not submit the form below it, which could be saved as it is
    await form.getByLabel('Code').fill(code);
    await form.getByRole('button', { name: 'All languages' }).click();
    await english.fill('');
    await all.getByRole('button', { name: 'Done' }).click();
    await expect(english).toBeFocused();
    expect(await created()).toBeUndefined();

    // Cancel leaves the names as they were
    await english.fill('Something else');
    await all.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toBeVisible();
    await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Sizes');

    await form.getByRole('button', { name: 'Create' }).click();
    await expect(form).toHaveCount(0);
    expect((await created())?.labels).toEqual({
      en: 'Sizes',
      'sv-SE': 'Storlekar'
    });
  });

  test('need one in the model language', async ({ page }) => {
    await page.goto('/default/attributes/new');
    const label = page.getByLabel('Label', { exact: true });
    await page.getByRole('button', { name: 'Missing in sv-SE' }).click();
    await label.fill('Kragstorlek');
    await expect(page.getByText('Fill in en too')).toBeVisible();
    await page.getByLabel('Code', { exact: true }).fill(`collar_${Date.now()}`);
    await page.getByRole('button', { name: 'Create attribute' }).click();

    // It goes to the language that is missing instead of saving
    await expect(page.getByRole('button', { name: 'Missing in en' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(label).toBeFocused();
    await label.fill('Collar size');
    await page.getByRole('button', { name: 'Create attribute' }).click();
    await expect(page).toHaveURL(/\/default\/attributes$/);
  });

  test('the model language is marked and stays on', async ({ page }) => {
    await page.goto('/default/settings/locales');
    const row = page.getByRole('row', { name: /^en / });
    await expect(row.getByText('model language')).toBeVisible();
    await expect(row.getByRole('switch')).toBeDisabled();
  });
});
