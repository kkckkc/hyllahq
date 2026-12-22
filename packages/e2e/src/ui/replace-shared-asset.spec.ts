import { expect, type Page, test } from '@playwright/test';
import { testPdf } from '../../../server/src/domain/ai/testPdf';

const base = '/api/workspaces/default';
const TITLE = 'Trail Backpack 30L';

type Linked = { inherited: boolean; hidden_here: boolean; asset: { id: string; name: string } };

const pdf = (text: string) => Buffer.from(testPdf([text]));

const upload = async (page: Page, name: string) => {
  const response = await page.request.post(`${base}/assets`, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${name}"`
    },
    data: pdf(name)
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

const linksOf = async (page: Page, entityId: string) =>
  (await (await page.request.get(`${base}/entities/${entityId}/assets`)).json()) as Linked[];

const nameOf = async (page: Page, assetId: string) =>
  (
    (await (await page.request.get(`${base}/assets/${assetId}`)).json()) as {
      name: string;
    }
  ).name;

/** Opens a record from the product list and returns its id. */
const openRecord = async (page: Page, title = TITLE) => {
  await page.goto('/default');
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Product', exact: true })
    .click();
  await page.getByRole('link', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  return new URL(page.url()).pathname.split('/').at(-1)!;
};

/** Picks a new file for an asset on the record's Assets tab. */
const pickNewFile = async (page: Page, name: string, file: string) => {
  await page
    .getByRole('navigation', { name: 'Record sections' })
    .getByRole('link', { name: /^Assets/ })
    .click();
  await page.getByRole('button', { name, exact: true }).click();
  const details = page.getByRole('complementary', { name: 'Asset details' });
  await expect(details.getByRole('heading', { name })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await details.getByRole('button', { name: 'Replace', exact: true }).click();
  await (await chooser).setFiles({ name: file, mimeType: 'application/pdf', buffer: pdf(file) });
};

test('replaces a file without a question when no other record uses it', async ({ page }) => {
  const entityId = await openRecord(page);
  const name = `replace-own-${Date.now()}.pdf`;
  const id = await upload(page, name);
  await link(page, entityId, id);
  await page.reload();

  await pickNewFile(page, name, `new-${name}`);

  await expect(page.getByText(`Replaced the file of ${name}`).first()).toBeVisible();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  expect(await nameOf(page, id)).toBe(`new-${name}`);
});

test('asks whether to replace a shared file everywhere or on this record', async ({ page }) => {
  const entityId = await openRecord(page);
  const entity = (await (await page.request.get(`${base}/entities/${entityId}`)).json()) as {
    entity_type_id: string;
    family_id: string;
  };
  const created = await page.request.post(`${base}/entities`, {
    data: { entity_type_id: entity.entity_type_id, family_id: entity.family_id }
  });
  expect(created.ok()).toBe(true);
  const other = ((await created.json()) as { id: string }).id;
  const dialog = page.getByRole('alertdialog');

  const name = `replace-shared-${Date.now()}.pdf`;
  const id = await upload(page, name);
  await link(page, entityId, id);
  await link(page, other, id);
  await page.reload();

  await pickNewFile(page, name, `here-${name}`);
  await expect(dialog).toContainText('This file is used on 2 records.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(await nameOf(page, id)).toBe(name);

  await pickNewFile(page, name, `here-${name}`);
  await dialog.getByRole('button', { name: 'Only on this record' }).click();
  await expect(page.getByText(`Replaced ${name} on this record`).first()).toBeVisible();
  await expect(
    page
      .getByRole('complementary', { name: 'Asset details' })
      .getByRole('heading', { name: `here-${name}` })
  ).toBeVisible();
  expect((await linksOf(page, other)).map(item => item.asset)).toMatchObject([{ id, name }]);

  await link(page, entityId, id);
  await page.reload();
  await pickNewFile(page, name, `all-${name}`);
  await dialog.getByRole('button', { name: 'Replace everywhere' }).click();
  await expect(page.getByText(`Replaced the file of ${name}`).first()).toBeVisible();
  expect((await linksOf(page, other)).map(item => item.asset)).toMatchObject([
    { id, name: `all-${name}` }
  ]);
  await page.request.delete(`${base}/entities/${other}`);
});

test('replaces an inherited file on a variant only', async ({ page }) => {
  const modelId = await openRecord(page, 'Merino Crew Sweater');
  const tree = (await (await page.request.get(`${base}/entities/${modelId}/tree`)).json()) as {
    items: { id: string; parent_id: string | null }[];
  };
  const variant = tree.items.find(item => item.parent_id === modelId)!;
  const name = `replace-inherited-${Date.now()}.pdf`;
  const id = await upload(page, name);
  await link(page, modelId, id);
  await page.goto(page.url().replace(modelId, variant.id));

  await pickNewFile(page, name, `variant-${name}`);
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('This file is linked on Model');
  await dialog.getByRole('button', { name: 'Only on this record' }).click();
  await expect(page.getByText(`Replaced ${name} on this record`).first()).toBeVisible();

  const links = await linksOf(page, variant.id);
  expect(links.find(item => item.asset.id === id)).toMatchObject({ hidden_here: true });
  expect(links.find(item => item.asset.name === `variant-${name}`)).toMatchObject({
    inherited: false
  });
  expect((await linksOf(page, modelId)).some(item => item.asset.id === id)).toBe(true);
});
