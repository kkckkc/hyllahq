import { expect, type Page, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { testPdf, testScannedPdf } from '../../../server/src/domain/ai/testPdf';
import { createMemoryStorage } from '../../../server/src/storage/memoryStorage';
import { askModel } from '../../../server/src/domain/ai/aiModel';
import { createGenerateContentJob } from '../../../server/src/domain/aiSuggestions/generateContentJob';
import { pickOption } from '../support/dropdown';
import { e2eEnv } from '../support/env';

/** A small red PNG. */
const PHOTO =
  'iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAARUlEQVRYhe3YsQkAMAwDwd9/Ng2VHdykOXBvELYeqdWXyeJIPceVd4qBjGUGEsFisBgsDhaDxWBxsCgtJpinipjypbMGD4yM+z0gokmtAAAAAElFTkSuQmCC';

const runGeneration = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [
      createGenerateContentJob(db, {
        config: loadServerConfig(e2eEnv).ai,
        model: askModel,
        // Generating content reads no files
        storage: createMemoryStorage()
      })
    ],
    id: 'ai-content-e2e',
    name: 'Content generation test worker',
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

// The model is a stub (see support/modelStub.mjs) that answers 'Stub value' to everything
test('suggests a value, accepts it, and rejects another from the queue', async ({ page }) => {
  await page.goto('/default/settings/ai');
  await page.getByLabel('Model', { exact: true }).fill('stub-model');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('AI settings saved')).toBeVisible();

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  const name = `E2E AI ${Date.now()}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  const suggestBrand = async () => {
    await page.getByRole('button', { name: 'Suggest a value for Brand' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Suggest', exact: true }).click();
    return page.getByRole('region', { name: 'Suggested for Brand' });
  };

  const proposal = await suggestBrand();
  await expect(proposal.getByText('Stub value')).toBeVisible();
  await expect(proposal.getByText('AI · stub-model')).toBeVisible();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('');
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Stub value');
  await expect(proposal).toBeHidden();

  await expect((await suggestBrand()).getByText('Stub value').first()).toBeVisible();
  await page.goto('/default/changes?view=suggestions');
  await page.getByRole('checkbox', { name: 'Select all' }).click();
  await page.getByRole('button', { name: 'Reject selected' }).click();
  await expect(page.getByText('There are no AI suggestions to review.')).toBeVisible();
});

// The stub classifies every record into the first category of the tree, with 90% confidence
test('suggests a category for a record and accepts it from the queue', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  const name = `E2E classify ${Date.now()}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  await page.getByRole('link', { name: 'Classification', exact: true }).click();
  await page.getByRole('button', { name: 'Suggest classification' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: 'Family' }).click();
  await dialog.getByRole('button', { name: 'Suggest', exact: true }).click();
  const suggestion = page.getByRole('region', { name: /^Category suggested: / });
  await expect(suggestion).toBeVisible();
  await expect(suggestion.getByText('High confidence · 90%')).toBeVisible();
  await expect(suggestion.getByText('The stub always picks it')).toBeVisible();

  await page.goto('/default/changes?view=classifications');
  await page.getByRole('combobox', { name: 'Minimum confidence' }).click();
  await page.getByRole('option', { name: 'High only' }).click();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: 'Select all shown' }).click();
  await page.getByRole('button', { name: 'Accept selected' }).click();
  await expect(page.getByText('There are no AI classifications to review.')).toBeVisible();
});

/** The web shop only takes the products of the Retail catalog. */
const chooseRetail = async (page: Page) => {
  await page.getByRole('button', { name: 'No catalogs' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Retail' }).click();
  await page.keyboard.press('Escape');
};

test('configures channel content generation and reviews a generated title', async ({ page }) => {
  await page.goto('/default/channels/web?tab=products');
  await page.getByRole('button', { name: 'Set up: AI content' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByLabel('Tone of voice').fill('Friendly and concise');
  const titleSettings = settings.getByRole('group', { name: 'Title', exact: true });
  await pickOption(titleSettings.getByRole('combobox'), 'Short description (short_description)');
  await titleSettings.getByLabel('Maximum characters').fill('40');
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(settings).toBeHidden();

  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  const name = `E2E generate ${Date.now()}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await chooseRetail(page);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Generate content' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await dialog.getByRole('link', { name: 'Open in Background jobs' }).click();
  await runGeneration();
  await page.getByRole('link', { name: 'Review generated content' }).click();
  const proposal = page.getByRole('row').filter({ hasText: name });
  await expect(proposal.getByText('Stub value')).toBeVisible({ timeout: 30_000 });
  await proposal.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Accept selected' }).click();
  await expect(proposal).toBeHidden();
});

test('fills empty content from the bulk action dialog', async ({ page }) => {
  // The channel writes titles to the short description, set in the test above
  const name = `E2E fill ${Date.now()}`;
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.waitForURL('**/catalog/*');
  const list = page.url();
  await page.getByRole('button', { name: 'New record' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await chooseRetail(page);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();

  const row = page.getByRole('row').filter({ hasText: name });
  const openTab = async () => {
    await page.goto(list);
    await page.getByLabel('Search records').fill(name);
    await row.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Bulk action' }).click();
    await page.getByRole('button', { name: 'AI fill empty cells' }).click();
  };
  await openTab();
  const dialog = page.getByRole('dialog', { name: 'Bulk action' });
  await expect(dialog.getByText('1 empty')).toBeVisible();
  const generate = dialog.getByRole('button', { name: 'Generate 1 value' });
  await expect(generate).toBeEnabled();
  await dialog.getByRole('button', { name: 'Preview' }).click();
  const sample = dialog.getByRole('row').filter({ hasText: name });
  await expect(sample.getByText('Stub value')).toBeVisible();
  await dialog.getByRole('button', { name: 'New sample' }).click();
  await expect(sample.getByText('Stub value')).toBeVisible();

  await dialog.getByRole('checkbox', { name: 'Title' }).uncheck();
  await expect(dialog.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Title' }).check();
  await generate.click();
  await dialog.getByRole('link', { name: 'Open in Background jobs' }).click();
  await runGeneration();
  await page.getByRole('link', { name: 'Review generated content' }).click();
  await expect(page.getByRole('row').filter({ hasText: name }).getByText('Stub value')).toBeVisible(
    { timeout: 30_000 }
  );

  // What awaits review is not generated again
  await openTab();
  await expect(dialog.getByText('1 awaiting review, left out')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
});

// The stub reads the brand 'Extracted brand' from any file, and tags any image 'stub-tag'
test('extracts a value from a file of a record, and tags an image', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('button', { name: 'New record' }).click();
  const name = `E2E extract ${Date.now()}`;
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  const entityId = new URL(page.url()).pathname.split('/').at(-1)!;

  const base = '/api/workspaces/default';
  const upload = async (file: string, type: string, data: Buffer) => {
    const response = await page.request.post(`${base}/assets`, {
      headers: { 'content-type': type, 'content-disposition': `attachment; filename="${file}"` },
      data
    });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { id: string }).id;
  };
  const scan = await upload(
    `scan-${Date.now()}.pdf`,
    'application/pdf',
    Buffer.from(await testScannedPdf())
  );
  expect(
    (
      await page.request.post(`${base}/entities/${entityId}/assets`, {
        data: { asset_id: scan, role: 'certificate' }
      })
    ).ok()
  ).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Extract from files' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(
    dialog.getByText('No text layer. The configured AI provider or model cannot read scanned PDFs')
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();

  const sheetName = `sheet-${Date.now()}.pdf`;
  const sheet = await upload(
    sheetName,
    'application/pdf',
    Buffer.from(testPdf([`Brand: ${name}`]))
  );
  const linked = await page.request.post(`${base}/entities/${entityId}/assets`, {
    data: { asset_id: sheet, role: 'certificate' }
  });
  expect(linked.ok()).toBe(true);

  await page.reload();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Extract from files' }).click();
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog.getByText('1 suggestion to review.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  const proposal = page.getByRole('region', { name: 'Suggested for Brand' });
  await expect(proposal.getByRole('link', { name: sheetName })).toBeVisible();
  await expect(proposal.getByText('Stub evidence')).toBeVisible();
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByLabel('Brand', { exact: true })).toHaveValue('Extracted brand');

  const photoName = `photo-${Date.now()}.png`;
  await upload(photoName, 'image/png', Buffer.from(PHOTO, 'base64'));
  await page.goto(`/default/assets?q=${photoName}`);
  const details = page.getByRole('complementary', { name: 'Asset details' });
  await details.getByRole('button', { name: 'Suggest tags' }).click();
  await details.getByRole('button', { name: 'Accept the tag stub-tag' }).click();
  await expect(details.getByRole('button', { name: 'Remove tag stub-tag' })).toBeVisible();
});
