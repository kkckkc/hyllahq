import type { TranslationItem } from '@hyllahq/api-types/translationsContract';
import { expect, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { askModel } from '../../../server/src/domain/ai/aiModel';
import { createTranslationSendJob } from '../../../server/src/domain/translations/translationJobs';
import { pickOption } from '../support/dropdown';
import { e2eEnv } from '../support/env';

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

/** Runs the queued translation jobs, against the model stub. */
const runTranslations = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [
      createTranslationSendJob(db, { config: loadServerConfig(e2eEnv).ai, model: askModel })
    ],
    id: 'ai-translation-e2e',
    name: 'AI translation test worker',
    maxConcurrency: 1,
    pollIntervalMs: 5,
    leaseDurationMs: 60_000,
    heartbeatIntervalMs: 1_000,
    pingIntervalMs: 60_000,
    jobTimeoutMs: 60_000,
    shutdownTimeoutMs: 1_000
  });
  try {
    await server.poll();
    await server.idle();
  } finally {
    await db.core.close();
  }
};

const firstNameToTranslate = async (page: Page, status = 'todo', language = locale) => {
  const response = await page.request.get(
    `${base}/translations/${language}/queue?status=${status}&limit=100`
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
  const source = `${base}/entities/${item.entity.id}/values/${item.attribute.id}/en/*/*`;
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

test('has the AI model translate, and submits the translations for approval', async ({ page }) => {
  await ensureLanguage(page);
  const item = await firstNameToTranslate(page);
  await page.goto(`/default/translations?locale=${locale}`);
  await page.getByRole('button', { name: 'Send to translation service' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send to translation service' });
  await pickOption(dialog.getByLabel('Service'), 'AI');
  await expect(dialog.getByText('AI translations are sent for approval')).toBeVisible();
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog).toBeHidden();

  // The filter for values at a service is kept in the address
  await page.goto(`/default/translations?locale=${locale}&status=at_service`);
  await expect(page.getByRole('button', { name: 'At a service', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  await runTranslations();

  await page.goto(`/default/translations?locale=${locale}&status=in_review`);
  await queueItem(page, item).click();
  await expect(
    page
      .getByRole('region', { name: 'Translate' })
      .getByText('This translation is waiting for approval.')
  ).toBeVisible();
});

test('shows glossary terms and suggests earlier translations', async ({ page }) => {
  // Untouched by the tests above, so there are still values to translate
  const locale = 'da';
  const created = await page.request.post(`${base}/locales`, {
    data: { code: locale, label: 'Danish', fallback_code: 'en' }
  });
  expect([201, 409]).toContain(created.status());

  await page.goto('/default/settings/glossary');
  await page.getByRole('button', { name: 'Add term' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add term' });
  await pickOption(dialog.getByLabel('Language'), 'Danish (da)');
  const item = await firstNameToTranslate(page, 'todo', locale);
  const source = String(item.source.value);
  await dialog.getByLabel('Term', { exact: true }).fill(source);
  await dialog.getByLabel('Translation', { exact: true }).fill('Voorkeursterm');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('cell', { name: 'Voorkeursterm' })).toBeVisible();

  // A value that was translated before its source was changed a little
  const other = await (async () => {
    const response = await page.request.get(`${base}/translations/${locale}/queue?limit=100`);
    const { items } = (await response.json()) as { items: TranslationItem[] };
    return items.find(
      candidate => candidate.attribute.code === 'name' && candidate.entity.id !== item.entity.id
    )!;
  })();
  const address = `${base}/entities/${other.entity.id}/values/${other.attribute.id}`;
  const similar = `${source}s`;
  expect((await page.request.put(`${address}/en/*/*`, { data: { value: similar } })).ok()).toBe(
    true
  );
  expect(
    (
      await page.request.put(`${address}/${locale}/*/*`, { data: { value: `${similar} (da)` } })
    ).ok()
  ).toBe(true);

  await page.goto(`/default/translations?locale=${locale}`);
  await queueItem(page, item).click();
  const assistance = page.getByRole('complementary', { name: 'Glossary and memory' });
  await expect(assistance.getByText('Voorkeursterm')).toBeVisible();
  const match = assistance.getByRole('button', { name: /% match/ }).first();
  await expect(match).toContainText(`${similar} (da)`);
  await match.click();
  await expect(page.getByRole('region', { name: 'Translate' }).getByRole('textbox')).toHaveValue(
    `${similar} (da)`
  );
});
