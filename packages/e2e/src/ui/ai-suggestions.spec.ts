import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { loadServerConfig } from '../../../server/src/config';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { askModel } from '../../../server/src/domain/ai/aiModel';
import { createGenerateContentJob } from '../../../server/src/domain/aiSuggestions/generateContentJob';
import { e2eEnv } from '../support/env';

const runGeneration = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [
      createGenerateContentJob(db, { config: loadServerConfig(e2eEnv).ai, model: askModel })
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

test('configures channel content generation and reviews a generated title', async ({ page }) => {
  await page.goto('/default/channels');
  await page
    .getByRole('row')
    .filter({ hasText: 'Web shop' })
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  const settings = page.getByRole('dialog');
  await settings.getByLabel('Tone of voice').fill('Friendly and concise');
  const titleSettings = settings.getByRole('group', { name: 'Title', exact: true });
  await titleSettings.getByRole('combobox').selectOption('short_description');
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
  await page.getByRole('button', { name: 'Create record' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Generate content' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await dialog.getByRole('link', { name: 'Open in Jobs' }).click();
  await runGeneration();
  await page.getByRole('link', { name: 'Review generated content' }).click();
  const proposal = page.getByRole('row').filter({ hasText: name });
  await expect(proposal.getByText('Stub value')).toBeVisible({ timeout: 30_000 });
  await proposal.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Accept selected' }).click();
  await expect(proposal).toBeHidden();
});
