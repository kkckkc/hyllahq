import { expect, type Page, test } from '@playwright/test';
import { testPdf } from '../../../server/src/domain/ai/testPdf';

const base = '/api/workspaces/default';

const upload = async (page: Page, name: string) => {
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

const link = async (page: Page, entityId: string, assetId: string) => {
  const response = await page.request.post(`${base}/entities/${entityId}/assets`, {
    data: { asset_id: assetId, role: 'certificate' }
  });
  expect(response.ok()).toBe(true);
};

/** Opens a record from the product list and returns its id. */
const openRecord = async (page: Page, title: string) => {
  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
};

const stageUnlink = async (page: Page, name: string) => {
  await page
    .getByRole('navigation', { name: 'Record sections' })
    .getByRole('link', { name: /^Assets/ })
    .click();
  await page.getByRole('button', { name, exact: true }).click();
  const details = page.getByRole('complementary', { name: 'Asset details' });
  await expect(details.getByRole('heading', { name })).toBeVisible();
  await details.getByRole('button', { name: 'Unlink' }).click();
  await expect(page.getByText(`Unlinked ${name}`).first()).toBeVisible();
};

const save = async (page: Page) => {
  const saved = page.waitForResponse(
    response => response.url().endsWith('/edits') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).ok()).toBe(true);
};

const TITLE = 'Trail Backpack 30L';

test('offers to delete an asset that no record links once its unlink is saved', async ({
  page
}) => {
  const entityId = await openRecord(page, TITLE);
  const offer = page.getByRole('button', { name: 'Delete asset', exact: true });
  const confirm = page.getByRole('alertdialog');

  const keptName = `unlink-kept-${Date.now()}.pdf`;
  const kept = await upload(page, keptName);
  await link(page, entityId, kept);
  await page.reload();
  await stageUnlink(page, keptName);
  await expect(offer).toBeHidden();
  await save(page);
  await expect(
    page.getByText(`${keptName} is no longer linked to any record`).first()
  ).toBeVisible();
  await offer.click();
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  expect((await page.request.get(`${base}/assets/${kept}`)).status()).toBe(200);

  const deletedName = `unlink-deleted-${Date.now()}.pdf`;
  const deleted = await upload(page, deletedName);
  await link(page, entityId, deleted);
  await page.reload();
  await stageUnlink(page, deletedName);
  await save(page);
  await offer.click();
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText(`Deleted ${deletedName}`).first()).toBeVisible();
  expect((await page.request.get(`${base}/assets/${deleted}`)).status()).toBe(404);
});

test('makes no offer for an asset that another record still links', async ({ page }) => {
  const entityId = await openRecord(page, TITLE);
  const entity = (await (await page.request.get(`${base}/entities/${entityId}`)).json()) as {
    entity_type_id: string;
    family_id: string;
  };
  const created = await page.request.post(`${base}/entities`, {
    data: { entity_type_id: entity.entity_type_id, family_id: entity.family_id }
  });
  expect(created.ok()).toBe(true);
  const other = ((await created.json()) as { id: string }).id;

  const name = `unlink-shared-${Date.now()}.pdf`;
  const id = await upload(page, name);
  await link(page, entityId, id);
  await link(page, other, id);
  await page.reload();
  await stageUnlink(page, name);
  // The use of the asset is read again after the save, which decides that there is no offer
  const checked = page.waitForResponse(response => response.url().endsWith(`/assets/${id}`));
  await save(page);
  expect(((await (await checked).json()) as { usage_count: number }).usage_count).toBe(1);
  await page.waitForTimeout(500);
  await expect(page.getByText(`${name} is no longer linked to any record`)).toHaveCount(0);
  await page.request.delete(`${base}/entities/${other}`);
});
