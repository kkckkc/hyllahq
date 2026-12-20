import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createPublicationApplyJob } from '../../../server/src/domain/workspacePublications/applyPublicationJob';
import { createPublicationCaptureJob } from '../../../server/src/domain/workspacePublications/publicationCaptureJob';
import type { FileStorage } from '../../../server/src/storage/fileStorage';
import { e2eEnv } from '../support/env';

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [
      createPublicationCaptureJob(db),
      // Models are read and written without files
      createPublicationApplyJob(db, {} as FileStorage)
    ],
    id: 'workspace-publication-e2e',
    name: 'Workspace publication test worker',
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

test('publishes products to a workspace that accepts them, and withdraws one', async ({ page }) => {
  const created = await page.request.post('/api/workspaces', {
    data: { id: 'franchise', name: 'Franchise' }
  });
  expect(created.ok()).toBe(true);

  const chooseBackpack = async () => {
    await page.goto('/default');
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Product', exact: true })
      .click();
    await page.getByRole('checkbox', { name: 'Select Trail Backpack 30L', exact: true }).check();
    await page.getByRole('button', { name: 'Publish to workspace' }).click();
    return page.getByRole('dialog', { name: 'Publish to workspace' });
  };

  const offer = await chooseBackpack();
  await offer.getByRole('textbox', { name: 'Name' }).fill('Franchise range');
  await offer.getByRole('textbox', { name: 'Workspace id' }).fill('franchise');
  await offer.getByRole('button', { name: 'Save' }).click();

  const publication = page.getByRole('region', { name: 'Franchise range' });
  await expect(publication.getByText('Waiting to be accepted')).toBeVisible();
  const publish = async () => {
    await publication.getByRole('button', { name: 'Publish new version' }).click();
    const dialog = page.getByRole('dialog', { name: /^Publish new version/ });
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(dialog).toBeHidden();
    await runJobs();
  };
  await publish();
  await expect(publication.getByRole('cell', { name: 'Ready' })).toBeVisible();

  await page.goto('/franchise/settings/shared-workspaces');
  const subscription = page.getByRole('region', { name: 'Franchise range' });
  await subscription.getByRole('button', { name: 'Accept' }).click();
  await page
    .getByRole('dialog', { name: /^Accept records from/ })
    .getByRole('button', { name: 'Accept' })
    .click();
  const apply = async () => {
    await subscription.getByRole('button', { name: 'Review and apply' }).click();
    return page.getByRole('dialog', { name: /^Apply version/ });
  };
  const first = await apply();
  await expect(first.getByRole('heading', { name: 'Attributes', exact: true })).toBeVisible();
  await first.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(first).toBeHidden();
  await runJobs();
  await expect(subscription.getByRole('cell', { name: 'Applied', exact: true })).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();

  const withdrawal = await chooseBackpack();
  await withdrawal.getByRole('radio', { name: 'Withdraw' }).check();
  await withdrawal.getByRole('button', { name: 'Save' }).click();
  await expect(publication.getByText('Withdrawn records')).toBeVisible();
  await publish();

  await page.goto('/franchise/settings/shared-workspaces');
  const second = await apply();
  await expect(second.getByText(/withdrawn and will be archived here/)).toBeVisible();
  await expect(second.getByText('Trail Backpack 30L')).toBeVisible();
  await second.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(second).toBeHidden();
  await runJobs();
  await expect(subscription.getByRole('cell', { name: 'Applied', exact: true })).toHaveCount(2);

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('tab', { name: /Archived/ }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
});
