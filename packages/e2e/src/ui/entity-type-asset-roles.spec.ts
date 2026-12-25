import { expect, test } from '@playwright/test';

test('limits the asset roles of an entity type and lists the links that no longer fit', async ({
  page
}) => {
  const base = '/api/workspaces/default';
  const post = async <T = { id: string }>(path: string, options: Record<string, unknown>) => {
    const response = await page.request.post(`${base}/${path}`, options);
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as T;
  };
  const type = await post('entity-types', {
    data: { code: 'e2e_accessory', label: 'E2E accessory' }
  });
  const record = await post('entities', { data: { entity_type_id: type.id } });
  const recordPage = `/default/catalog/${type.id}/${record.id}?tab=assets`;

  // A new type takes no assets
  await page.goto(recordPage);
  await expect(page.getByText('take no assets until asset roles are chosen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Link from library' })).toBeDisabled();
  await page.getByRole('link', { name: 'Open the entity type' }).click();

  // The record page has a tab of the same name, so the entity type has to be there first
  const openAssets = async () => {
    await expect(page.getByRole('region', { name: 'Record display' })).toBeVisible();
    await page.getByRole('tab', { name: 'Assets' }).click();
  };
  await openAssets();
  const roles = page.getByRole('region', { name: 'Asset roles' });
  await roles.getByRole('checkbox', { name: 'Certificate: Documents' }).click();
  await roles.getByRole('checkbox', { name: 'Test report: Documents' }).click();
  await page.getByRole('button', { name: 'Save entity type' }).click();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeHidden();

  await page.goto(recordPage);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^Upload to/ }).click();
  await (await chooser).setFiles({
    name: 'e2e-accessory.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7 e2e accessory')
  });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: /^Role of/ }).click();
  await expect(page.getByRole('option')).toHaveText(['Certificate', 'Test report']);
  await page.getByRole('option', { name: 'Certificate' }).click();
  await dialog.getByRole('button', { name: 'Add 1 asset' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'e2e-accessory.pdf' })).toBeVisible();
  // Links on a record are kept with its other changes until they are saved
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(save).toBeDisabled();

  // The link outlives the role, and is listed until it is dealt with
  await page.goto(`/default/entity-types/${type.id}`);
  await openAssets();
  await roles.getByRole('checkbox', { name: 'Certificate: Documents' }).click();
  await page.getByRole('button', { name: 'Save entity type' }).click();
  const review = page.getByRole('region', { name: 'Linked assets to review' });
  await expect(review.getByRole('row', { name: /e2e-accessory\.pdf/ })).toContainText(
    'Certificate'
  );
  await review.getByRole('link').click();
  await expect(page.getByRole('alert')).toContainText('no longer take this in the role');
});

test('requires images per channel on an entity type, which a family can tighten', async ({
  page
}) => {
  const base = '/api/workspaces/default';
  const post = async (path: string, data: Record<string, unknown>) => {
    const response = await page.request.post(`${base}/${path}`, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await post('channels', { code: 'e2e_assets', label: 'E2E assets' });
  const type = await post('entity-types', {
    code: 'e2e_required_assets',
    label: 'E2E required assets',
    asset_roles: [
      { role: 'gallery', kinds: null },
      { role: 'size_chart', kinds: null }
    ]
  });
  const record = await post('entities', { entity_type_id: type.id });

  await page.goto(`/default/entity-types/${type.id}`);
  await page.getByRole('tab', { name: 'Assets' }).click();
  const required = page.getByRole('region', { name: 'Required assets' });
  // A role that takes several kinds is listed once for each
  await expect(required.getByRole('row', { name: /^Size chart: / })).toHaveCount(2);
  await required.getByRole('checkbox', { name: 'Gallery is required in E2E assets' }).click();
  await required.getByRole('button', { name: /^Gallery is required in E2E assets: Min 1/ }).click();
  const settings = page.getByRole('dialog', { name: 'Gallery · E2E assets' });
  await settings.getByRole('textbox', { name: 'At least' }).fill('2');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save entity type' }).click();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeHidden();
  await expect(
    required.getByRole('button', { name: 'Gallery is required in E2E assets: Min 2, Blocks' })
  ).toBeVisible();

  const families = (await (
    await page.request.get(`${base}/entity-types/${type.id}/families`)
  ).json()) as { id: string }[];
  await page.goto(`/default/entity-types/${type.id}/families/${families[0]!.id}`);
  await expect(
    required.getByRole('checkbox', { name: 'Gallery is required in E2E assets' })
  ).toBeDisabled();
  await required.getByRole('button', { name: /^Gallery is required in E2E assets: Min 2/ }).click();
  await expect(settings.getByRole('switch')).toBeDisabled();
  await settings.getByRole('textbox', { name: 'At least' }).fill('3');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save family' }).click();
  await expect(page.getByRole('button', { name: 'Discard' })).toBeHidden();

  await page.goto(`/default/catalog/${type.id}/${record.id}?tab=readiness`);
  await page.getByText('E2E assets').first().click();
  await expect(page.getByText('Gallery: 0 of 3 required')).toBeVisible();
});
