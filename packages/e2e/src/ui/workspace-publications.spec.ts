import { expect, test } from '@playwright/test';
import { createJobServer } from '../../../job-server/src/worker';
import { createSqliteDatabase } from '../../../server/src/db/sqliteDatabase';
import { createRecurringJob } from '../../../server/src/domain/recurring/recurringJob';
import { createPublicationApplyJob } from '../../../server/src/domain/workspacePublications/applyPublicationJob';
import { createPublicationCaptureJob } from '../../../server/src/domain/workspacePublications/publicationCaptureJob';
import { createFsStorage } from '../../../server/src/storage/fsStorage';
import { addCondition } from '../support/conditions';
import { pickOption } from '../support/dropdown';
import { e2eEnv } from '../support/env';

const IMAGE =
  'iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAARUlEQVRYhe3YsQkAMAwDwd9/Ng2VHdykOXBvELYeqdWXyeJIPceVd4qBjGUGEsFisBgsDhaDxWBxsCgtJpinipjypbMGD4yM+z0gokmtAAAAAElFTkSuQmCC';

/** The list of what is repeated looks for news every five seconds. */
const SLOW = { timeout: 20_000 };

const runJobs = async () => {
  const db = createSqliteDatabase(e2eEnv['SQLITE_PATH']!);
  const server = createJobServer({
    db,
    definitions: [
      createRecurringJob(db),
      createPublicationCaptureJob(db),
      createPublicationApplyJob(db, createFsStorage(e2eEnv['STORAGE_FS_PATH']!))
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
    await page.getByRole('button', { name: 'Release' }).click();
    await page.getByRole('menuitem', { name: 'Publish to workspace' }).click();
    return page.getByRole('dialog', { name: 'Publish to workspace' });
  };

  // An image on the product, which comes with it
  const image = `backpack-${Date.now()}.png`;
  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: 'Trail Backpack 30L' }).click();
  await expect(page.getByRole('heading', { name: 'Trail Backpack 30L', level: 1 })).toBeVisible();
  const entityId = new URL(page.url()).pathname.split('/').at(-1)!;
  const base = '/api/workspaces/default';
  const uploaded = await page.request.post(`${base}/assets`, {
    headers: {
      'content-type': 'image/png',
      'content-disposition': `attachment; filename="${image}"`
    },
    data: Buffer.from(IMAGE, 'base64')
  });
  expect(uploaded.ok()).toBe(true);
  const linked = await page.request.post(`${base}/entities/${entityId}/assets`, {
    data: { asset_id: ((await uploaded.json()) as { id: string }).id, role: 'lifestyle' }
  });
  expect(linked.ok()).toBe(true);
  const linkId = ((await linked.json()) as { id: string }).id;

  // A placement in a tree of its own, which the franchise can receive into one of its trees
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(path, { data });
    expect(response.ok()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await post(`${base}/category-trees`, { code: 'range', label: 'Range' });
  const category = await post(`${base}/category-trees/range/categories`, {
    code: 'packs',
    label: 'Packs'
  });
  await post(`${base}/entities/${entityId}/categories`, { category_id: category.id });
  await post('/api/workspaces/franchise/category-trees', { code: 'shelves', label: 'Shelves' });

  const offer = await chooseBackpack();
  await expect(offer.getByRole('radio', { name: 'Only the 1 selected record' })).toBeChecked();
  await offer.getByRole('textbox', { name: 'Name' }).fill('Franchise range');
  await offer.getByRole('combobox', { name: 'Workspace' }).click();
  await page.getByRole('option', { name: /Franchise/ }).click();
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

  await subscription.getByRole('button', { name: 'Map content' }).click();
  const mapping = page.getByRole('dialog', { name: /^What to receive from/ });
  await pickOption(mapping.getByLabel('Range'), 'Shelves');
  await mapping.getByRole('button', { name: 'Save and apply' }).click();
  await expect(mapping).toBeHidden();
  await runJobs();
  await expect(subscription.getByRole('cell', { name: 'Applied', exact: true })).toBeVisible();
  const placed = await page.request.get(
    '/api/workspaces/franchise/category-trees/shelves/categories'
  );
  expect(await placed.json()).toEqual([expect.objectContaining({ code: 'packs' })]);
  const [shelf] = (await placed.json()) as { id: string }[];
  const records = await page.request.get(
    `/api/workspaces/franchise/categories/${shelf!.id}/entities`
  );
  expect(await records.json()).toMatchObject({ total: 1 });
  // Left as it was for the other tests
  for (const path of [
    `entities/${entityId}/categories/${category.id}`,
    `categories/${category.id}`,
    'category-trees/range'
  ]) {
    expect((await page.request.delete(`${base}/${path}`)).ok()).toBe(true);
  }

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
  await page.goto(`/franchise/assets?q=${image}`);
  await expect(page.getByText(image).first()).toBeVisible();
  // Left as it was for the other tests
  expect((await page.request.delete(`${base}/entities/${entityId}/assets/${linkId}`)).ok()).toBe(
    true
  );

  const original = (await (await page.request.get(`${base}/entities/${entityId}`)).json()) as {
    entity_type_id: string;
    family_id: string;
  };
  const family = await page.request.post(
    `${base}/entity-types/${original.entity_type_id}/families`,
    {
      data: { code: 'publication_test', label: 'Publication test' }
    }
  );
  expect(family.ok()).toBe(true);
  const familyId = ((await family.json()) as { id: string }).id;
  expect(
    (
      await page.request.patch(`${base}/entities/${entityId}`, {
        data: { family_id: familyId }
      })
    ).ok()
  ).toBe(true);
  await page.goto('/default/settings/shared-workspaces');
  await publication.getByRole('button', { name: 'Publish new version' }).click();
  const structuralPublish = page.getByRole('dialog', { name: /^Publish new version/ });
  await expect(
    structuralPublish.getByRole('heading', { name: 'Structural changes (1)' })
  ).toBeVisible();
  await expect(
    structuralPublish.getByText(/Trail Backpack 30L.*Family.*publication_test/)
  ).toBeVisible();
  await structuralPublish.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(structuralPublish).toBeHidden();
  await runJobs();
  await page.goto('/franchise/settings/shared-workspaces');
  const structuralApply = await apply();
  await expect(
    structuralApply.getByRole('heading', { name: 'Structural changes (1)' })
  ).toBeVisible();
  await expect(
    structuralApply.getByText(/Trail Backpack 30L.*Family.*publication_test/)
  ).toBeVisible();
  await structuralApply.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(structuralApply).toBeHidden();
  await runJobs();
  await expect(subscription.getByRole('cell', { name: 'Applied', exact: true })).toHaveCount(2);
  expect(
    (
      await page.request.patch(`${base}/entities/${entityId}`, {
        data: { family_id: original.family_id }
      })
    ).ok()
  ).toBe(true);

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
  await expect(subscription.getByRole('cell', { name: 'Applied', exact: true })).toHaveCount(3);

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('tab', { name: /Archived/ }).click();
  await expect(page.getByRole('link', { name: 'Trail Backpack 30L' })).toBeVisible();
});

test('publishes what matches a search, and shows its criteria', async ({ page }) => {
  const created = await page.request.post('/api/workspaces', {
    data: { id: 'outlet', name: 'Outlet' }
  });
  expect(created.ok()).toBe(true);
  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('searchbox', { name: 'Search records' }).fill('Backpack');
  await expect(page).toHaveURL(/q=Backpack/);
  const openDialog = async () => {
    await page.getByRole('button', { name: 'More actions' }).first().click();
    await page.getByRole('menuitem', { name: 'Publish to workspace' }).click();
    return page.getByRole('dialog', { name: 'Publish to workspace' });
  };

  const dialog = await openDialog();
  await expect(
    dialog.getByRole('radio', { name: 'Publish records matching this search' })
  ).toBeChecked();
  await expect(dialog.getByText(/matching “Backpack”/)).toBeVisible();
  await expect(dialog.getByText(/match(es)? now/)).toBeVisible();
  await expect(
    dialog.getByRole('checkbox', { name: 'Withdraw records that stop matching' })
  ).not.toBeChecked();
  // The other test may have published to another workspace already
  const publishTo = dialog.getByRole('combobox', { name: 'Publish to' });
  if (await publishTo.isVisible()) {
    await publishTo.click();
    await page.getByRole('option', { name: 'Another workspace' }).click();
  }
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Outlet range');
  await dialog.getByRole('combobox', { name: 'Workspace', exact: true }).click();
  await page.getByRole('option', { name: /Outlet/ }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();

  const publication = page.getByRole('region', { name: 'Outlet range' });
  await expect(publication.getByText(/matching “Backpack”/)).toBeVisible();
  await publication.getByRole('button', { name: 'Edit criteria: Product' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit criteria: Product' });
  const status = await addCondition(editor, 'Status');
  const save = editor.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await status.getByLabel('Active').check();
  await expect(editor.getByText(/[1-9]\d* records? match(es)? now/)).toBeVisible();
  await save.click();
  await expect(editor).toBeHidden();
  await expect(publication.getByText(/matching “Backpack” · status Active/)).toBeVisible();
  const withdraws = publication.getByRole('switch', {
    name: 'Withdraw records that stop matching'
  });
  await expect(withdraws).not.toBeChecked();
  await withdraws.click();
  await expect(withdraws).toBeChecked();
  await publication.getByRole('button', { name: 'Publish new version' }).click();
  const preview = page.getByRole('dialog', { name: /^Publish new version/ });
  await expect(preview.getByText(/New since the last version: [1-9]/)).toBeVisible();
  await expect(preview.getByText('Changed since the last version: 0')).toBeVisible();
  await preview.getByRole('button', { name: 'Cancel' }).click();

  await publication.getByRole('button', { name: 'Publish on a schedule' }).click();
  const schedule = page.getByRole('dialog', { name: 'Publish on a schedule' });
  await schedule.getByLabel('Time', { exact: true }).fill('06:15');
  await schedule.getByRole('button', { name: 'Save schedule' }).click();
  await expect(schedule).toBeHidden();
  await expect(publication.getByText('Every day at 06:15')).toBeVisible();
  await publication.getByRole('button', { name: 'Run now' }).click();
  await expect
    .poll(async () => {
      await runJobs();
      return publication.getByText(/· Published/).count();
    }, SLOW)
    .toBe(1);
  await expect(publication.getByRole('cell', { name: 'Ready' })).toBeVisible();
  await publication.getByRole('button', { name: 'Run now' }).click();
  await expect
    .poll(async () => {
      await runJobs();
      return publication.getByText(/Skipped: Nothing changed since the previous run/).count();
    }, SLOW)
    .toBe(1);
  await publication.getByRole('button', { name: 'Pause' }).click();
  await expect(publication.getByText('Paused', { exact: true })).toBeVisible();
});
