import { spawnSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createAssetThumbnailJob } from '../../../server/src/domain/assets/assetThumbnailJob';
import { testPdf } from '../../../server/src/domain/ai/testPdf';
import { createFsStorage } from '../../../server/src/storage/fsStorage';
import { e2eEnv } from '../support/env';

const runThumbnails = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const storage = createFsStorage(e2eEnv['STORAGE_FS_PATH']!);
  const server = createJobServer({
    db,
    definitions: [createAssetThumbnailJob(db, storage, { db, maxFileBytes: 200 * 1024 * 1024 })],
    id: 'asset-thumbnail-e2e',
    name: 'Thumbnail test worker',
    // Enough to also take the jobs that other tests left behind
    maxConcurrency: 20,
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

test('refreshes PDF thumbnails in the library and record Assets tab, with icon fallback', async ({
  page
}) => {
  test.skip(spawnSync('pdftoppm', ['-v']).status !== 0, 'Poppler is optional');
  test.setTimeout(90_000);
  const base = '/api/workspaces/default';
  const upload = async (name: string) => {
    const response = await page.request.post(`${base}/assets`, {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${name}"`
      },
      data: Buffer.from(testPdf([name]))
    });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { id: string }).id;
  };
  const libraryName = `preview-library-${Date.now()}.pdf`;
  const libraryId = await upload(libraryName);
  await page.goto(`/default/assets?q=${libraryName}`);
  const card = page.getByRole('button', { name: new RegExp(libraryName) });
  await expect(card.locator('[data-kind="document"] svg')).toBeVisible();
  await runThumbnails();
  await expect(card.locator('img')).toBeVisible({ timeout: 25_000 });
  await expect
    .poll(() => card.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);

  // A stored thumbnail can be unavailable (for example if its file was lost).
  await page.route(`**/assets/${libraryId}/thumbnail?*`, route => route.fulfill({ status: 404 }));
  await page.reload();
  await expect(card.locator('[data-kind="document"] svg')).toBeVisible();

  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: 'Trail Backpack 30L' }).click();
  await expect(page.getByRole('heading', { name: 'Trail Backpack 30L', level: 1 })).toBeVisible();
  const entityId = new URL(page.url()).pathname.split('/').at(-1)!;
  const recordName = `preview-record-${Date.now()}.pdf`;
  const recordId = await upload(recordName);
  const linked = await page.request.post(`${base}/entities/${entityId}/assets`, {
    data: { asset_id: recordId, role: 'certificate' }
  });
  expect(linked.ok()).toBe(true);
  // The page does not know of a link made outside it
  await page.reload();
  await page
    .getByRole('navigation', { name: 'Record sections' })
    .getByRole('link', { name: /^Assets/ })
    .click();
  const tile = page
    .locator('li')
    .filter({ has: page.getByText(recordName, { exact: true }) })
    .first();
  await expect(tile.locator('[data-kind="document"] svg')).toBeVisible();
  await runThumbnails();
  await expect(tile.locator('img')).toBeVisible({ timeout: 25_000 });
  await expect
    .poll(() => tile.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
});

test('shows a PDF thumbnail on a record while its link is an unsaved change', async ({ page }) => {
  test.skip(spawnSync('pdftoppm', ['-v']).status !== 0, 'Poppler is optional');
  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: 'Trail Backpack 30L' }).click();
  await expect(page.getByRole('heading', { name: 'Trail Backpack 30L', level: 1 })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Record sections' })
    .getByRole('link', { name: /^Assets/ })
    .click();

  const name = `preview-unsaved-${Date.now()}.pdf`;
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Upload to/ }).click();
  await (await chooser).setFiles({
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from(testPdf([name]))
  });
  const dialog = page.getByRole('dialog');
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden();

  const tile = page.getByRole('button', { name, exact: true });
  await tile.click();
  const details = page.getByRole('complementary', { name: 'Asset details' });
  await expect(details.getByRole('heading', { name })).toBeVisible();
  await expect(tile.locator('[data-kind="document"] svg')).toBeVisible();
  await expect(details.locator('[data-kind="document"] svg')).toBeVisible();

  await runThumbnails();
  await expect(tile.locator('img')).toBeVisible({ timeout: 10_000 });
  await expect(details.locator('img')).toBeVisible();
  await expect(page.getByText('1 unsaved change', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('No unsaved changes', { exact: true })).toBeVisible();
  await expect(tile.locator('img')).toBeVisible();
});
