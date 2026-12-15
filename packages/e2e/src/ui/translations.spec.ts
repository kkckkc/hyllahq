import type { TranslationItem } from '@hyllahq/api-types/translationsContract';
import { expect, type Page, test } from '@playwright/test';

const base = '/api/workspaces/default';

/** A language of its own, so the seeded translations stay as they are. */
const locale = 'nl';

/** Adds the language unless an earlier test did. */
const ensureLanguage = async (page: Page) => {
  const created = await page.request.post(`${base}/locales`, {
    data: { code: locale, label: 'Dutch', fallback_code: 'en' }
  });
  expect([201, 409]).toContain(created.status());
};

const firstNameToTranslate = async (page: Page, status = 'todo') => {
  const response = await page.request.get(
    `${base}/translations/${locale}/queue?status=${status}&limit=100`
  );
  expect(response.ok()).toBe(true);
  const { items } = (await response.json()) as { items: TranslationItem[] };
  const item = items.find(candidate => candidate.attribute.code === 'name');
  expect(item).toBeDefined();
  return item!;
};

const queueItem = (page: Page, item: TranslationItem) =>
  page
    .getByRole('navigation', { name: 'Queue' })
    .getByRole('button')
    .filter({ hasText: item.entity.title })
    .filter({ hasText: item.attribute.label });

test('works through the translations of a language', async ({ page }) => {
  await ensureLanguage(page);
  const item = await firstNameToTranslate(page);
  await page.goto(`/default/translations?locale=${locale}`);
  await expect(page.getByRole('heading', { name: 'Translations', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Dutch: \d+% translated$/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  await queueItem(page, item).click();
  const editor = page.getByRole('region', { name: 'Translate' });
  await expect(editor.getByRole('link', { name: item.entity.title })).toBeVisible();
  // For a name the record's title is the source too; the source comes after the title
  await expect(editor.getByText(String(item.source.value), { exact: true }).last()).toBeVisible();

  // The length limit of the name is checked while typing
  const translation = editor.getByRole('textbox');
  await translation.fill('x'.repeat(121));
  await expect(editor.getByText('121 / 120')).toBeVisible();
  await expect(editor.getByRole('alert')).toHaveText('At most 120 characters');
  await expect(editor.getByRole('button', { name: 'Save and next' })).toBeDisabled();

  await translation.fill(`${item.source.value} (nl)`);
  await translation.press('ControlOrMeta+Enter');
  await expect(page.getByText('Translation saved')).toBeVisible();
  await expect(queueItem(page, item)).toHaveCount(0);

  // A change to the source makes the translation outdated, with the change marked
  const source = `${base}/entities/${item.entity.id}/values/${item.attribute.id}/en/*`;
  expect(
    (await page.request.put(source, { data: { value: `${item.source.value} Mark II` } })).ok()
  ).toBe(true);
  await page.goto(`/default/translations?locale=${locale}&status=outdated`);
  await queueItem(page, item).click();
  await expect(editor.getByText('changed since the translation')).toBeVisible();
  await expect(editor.locator('ins')).toHaveText(' Mark II');
  await expect(translation).toHaveValue(`${item.source.value} (nl)`);
  await editor.getByRole('button', { name: 'Still correct' }).click();
  await expect(page.getByText('Translation kept as it is')).toBeVisible();
  await expect(queueItem(page, item)).toHaveCount(0);
});

test('submits translations for review when the language requires it', async ({ page }) => {
  await ensureLanguage(page);
  expect(
    (
      await page.request.patch(`${base}/locales/${locale}`, {
        data: { review_translations: true }
      })
    ).ok()
  ).toBe(true);

  const item = await firstNameToTranslate(page);
  await page.goto(`/default/translations?locale=${locale}`);
  await expect(
    page.getByText('Translations into Dutch are submitted for approval before they are applied.')
  ).toBeVisible();
  await queueItem(page, item).click();
  const editor = page.getByRole('region', { name: 'Translate' });
  await editor.getByRole('textbox').fill(`${item.source.value} (nl)`);
  await editor.getByRole('button', { name: 'Save and next' }).click();
  await expect(page.getByText('Translation submitted for review')).toBeVisible();

  await page.getByRole('button', { name: 'In review', exact: true }).click();
  await expect(page).toHaveURL(/status=in_review/);
  await queueItem(page, item).click();
  await expect(editor.getByText('This translation is waiting for approval.')).toBeVisible();
  await expect(editor.getByRole('textbox')).toHaveAttribute('readonly', '');
});
